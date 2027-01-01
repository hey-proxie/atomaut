// @ts-check
import { Worker } from "node:worker_threads";

import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { toolVersionOf } from "../plugins/health-report/health-read.ts";
import { BoardLoad } from "./board-load/board-load.ts";
import { liveUsageSeams } from "./board-load/usage.ts";
import { startBoardThread } from "./board-thread.ts";
import { startBoardUse } from "./board-use/board-use.ts";
import { declaredRepositories } from "./change-hints/declared.ts";
import { sourceBook } from "./change-hints/source-book.ts";
import type { SourceBook } from "./change-hints/source-book.types.ts";
import { startChangeHints } from "./change-hints/start.ts";
import { startHealth } from "./instance-health/health-route.ts";
import { agentOrgVersionDefault } from "./plugin-settings/plugin-contract.ts";
import { log } from "./pool/pool-state.ts";
import { startOutageLines } from "./repeated-reads/board-reads.ts";
import { doesStartReviewers } from "./reviewer-port/concern-states.ts";
import { loadReviewerGate } from "./reviewer-port/reviewer-port.ts";
import { realOriginRun, warmOrigins } from "./reviewer-port/reviewer-port/clone-repositories.ts";
import type { StopHints } from "./server.types.ts";
import type { BoardDependencies } from "./server/board-types.types.ts";
import type { createBoard } from "./server/create-board.ts";
import { makeInstance } from "./server/instance.ts";
import type { Instance } from "./server/instance.types.ts";
import { liveIgnoreSeams, writeSearchIgnores } from "./server/search-ignore.ts";
import { startStoppable } from "./server/serving/stop-signals.ts";
import { startTimers } from "./server/serving/timers.ts";
import { checkGhWrapperAtStart } from "./server/start-up-check.ts";
import { readTicketSettings } from "./settings/host-file-reading.ts";
import type { TicketSettings } from "./settings/index.types.ts";
import { claimantOf } from "./settings/instance-identity.ts";
import { REQUEST_THREAD } from "./thread-messages.ts";

export type { QueueListEntry, QueueView } from "./queue-view/queue-view.ts";
export type { HeldEntryView, QueueEntryView, RunDetailEntry } from "./queue-view/queue-view.types.ts";
export type { SavedChoice, WritersView } from "./read-routes.ts";
export { hasKey } from "./read-routes.ts";
export type { PickView, ProjectView, TicketsPageView, TicketView } from "./read-routes.types.ts";
export type { ConfigView } from "./read-routes/page-reads.ts";
export type { BoardDependencies } from "./server/board-types.types.ts";
export { createBoard } from "./server/create-board.ts";
export { FEEDBACK_MS, REVIEW_START_MS, STALL_LOOK_MS, startFeedbackSweeps, TRACKER_MS } from "./server/feedback-sweeps.ts";
export type { Sweeping } from "./server/feedback-sweeps.types.ts";
export type { QueueChildrenView } from "./server/queue-requests.types.ts";
export { STOPPED_BEFORE_QUEUEING } from "./server/queue-taken.ts";
export type { ChoiceView } from "./server/saved-choice.types.ts";
export { checkGhWrapperAtStart, runNodeProgram } from "./server/start-up-check.ts";

/**
 * It still takes `--no-open`, so a script that passes it keeps working.
 * The load is made first, so every synchronous spawn from start-up on is in `/api/health`'s ledger.
 * The HTTP server runs on the request thread, so the pool's synchronous calls hold no request.
 */
export async function serve(): Promise<void> {
  refuseUnknownFlags(["--no-open"], { entry: new URL("../commands/ticket-mode/server-cli.ts", import.meta.url).href, command: "atomaut ticket:serve" });
  startBoardUse();
  const load = new BoardLoad(liveUsageSeams());
  const health = startHealth("ticket:serve", load);
  const settings = await settingsAtStart();
  startOutageLines();
  const instance = await makeInstance(settings, { load, health });
  await startStoppable(instance);
  await openSession(instance.board.pool);
  await startServing(instance);
}

/** The settings, with what must be done before the pool is made: the reviewer gate loads first, because the pool reads it (`reviewer-port.ts`). */
async function settingsAtStart(): Promise<TicketSettings> {
  const settings = readTicketSettings();
  writeSearchIgnores(settings, liveIgnoreSeams(log));
  if (doesStartReviewers(settings) || settings.reviewerRequired) await loadReviewerGate();
  await checkGhWrapperAtStart();
  return settings;
}

async function openSession(pool: Instance["board"]["pool"]): Promise<void> {
  await pool.ensureSession();
  await pool.reconcile();
}

/**
 * Starts the request thread, which listens, then the timers and, beside them, the change hints.
 *
 * @param instance the instance that starts serving
 */
async function startServing(instance: Instance): Promise<void> {
  const { settings, health, board, boardDeps, live } = instance;
  health.counting(() => boardDeps.codeHost.readCallCounts?.() ?? null);
  const sources = sourceBookOf(settings);
  live.thread = startRequestThread(instance, sources);
  startTimers(board, boardDeps, () => live.isStopping);
  live.stopHints = await startHintsBesideTimers(board.pool, settings.stateDir, sources);
}

function startRequestThread({ settings, health, board, boardDeps, jobserver }: Instance, sources: SourceBook): ReturnType<typeof startBoardThread> {
  return startBoardThread({
    board, health: health.view, terminal: settings.terminal, budgetWaits: () => jobserver.waiting(), eventSources: sources.rows,
    data: threadData(settings, boardDeps),
    start: (workerData) => new Worker(new URL("request-thread.ts", import.meta.url), { workerData }),
    listening: (port) => {
      board.resumeWrites();
      announceListening(port, settings);
    },
  });
}

function threadData(settings: TicketSettings, { key, queuePath, choicePath }: BoardDependencies): Parameters<typeof startBoardThread>[0]["data"] {
  const paths = { queuePath, choicePath };
  return { role: REQUEST_THREAD, settings, key, claimant: claimantOf(settings), paths, toolVersion: toolVersionOf(), agentOrgVersion: agentOrgVersionDefault() };
}

function announceListening(port: number, { herdrSession, worktreeRoot }: TicketSettings): void {
  process.stdout.write(`ticket mode instance: 127.0.0.1:${port}, which serves no page\n  open the board: atomaut ticket:ui\n`
    + `  watch the workers: herdr session attach ${herdrSession}\n  worktrees under ${worktreeRoot}\n`);
}

/**
 * What keeps each repository's source of change hints for the board of `settings` (HEY-287).
 *
 * @param settings the board's settings
 * @param settings.clones the host's clones
 * @param settings.eventSources what `tickets.eventSources` names
 * @param settings.stateDir the board's state directory
 */
function sourceBookOf({ clones, eventSources, stateDir }: TicketSettings): SourceBook {
  return sourceBook({ clones, settings: eventSources, stateDir, origins: (cloned) => warmOrigins(cloned, realOriginRun), declared: declaredRepositories, log });
}

/**
 * Beside the timers, never instead of them: a delivery the host's receiver stored, or an event `gh event listen` prints, has its pull request read at once (HEY-287). Answers what stops the sources, whose listeners are processes of the board's own and end with it.
 *
 * @param pool the board's pool
 * @param stateDirectory the board's state directory
 * @param book where each repository's source is kept
 */
async function startHintsBesideTimers(pool: ReturnType<typeof createBoard>["pool"], stateDirectory: string, book: SourceBook): Promise<StopHints> {
  const reads = pool.hintedReads?.();
  if (reads === undefined) return () => undefined;
  return startChangeHints({ env: process.env, stateDir: stateDirectory, reads, book, log });
}
