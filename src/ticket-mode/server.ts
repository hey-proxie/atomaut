// @ts-check
import { availableParallelism, constants, loadavg } from "node:os";
import { Worker } from "node:worker_threads";

import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { keptLanding } from "../lib/state-files/kept-writes.ts";
import { toolVersionOf } from "../plugins/health-read.ts";
import { realExecAsync } from "../plugins/real-seams.ts";
import { parkedKeys } from "./board-filing/descent/chains.ts";
import { BoardLoad } from "./board-load/board-load.ts";
import { liveUsageSeams } from "./board-load/usage.ts";
import { boardSignalsPath, setSignals } from "./board-signals/store.ts";
import { startBoardThread } from "./board-thread.ts";
import { declaredRepositories } from "./change-hints/declared.ts";
import { sourceBook } from "./change-hints/source-book.ts";
import type { SourceBook } from "./change-hints/source-book.types.ts";
import { startChangeHints } from "./change-hints/start.ts";
import { ciDaysPath } from "./ci-spend/ledger.ts";
import { ciLedgerSweep } from "./ci-spend/ledger-sweep.ts";
import { CLONE_INSTALL_MS, cloneInstallSweep } from "./clone-install/sweep.ts";
import { boardDependencySweep } from "./dependency-updates/board.ts";
import { startHealth } from "./health-route.ts";
import { fileLedger } from "./idle-fill/ledger.ts";
import { idleFillSweep } from "./idle-fill/sweep.ts";
import type { IdleFillDependencies } from "./idle-fill/sweep.types.ts";
import { operatorOf } from "./operator/sweep.ts";
import { agentOrgVersionDefault } from "./plugin-settings/plugin-contract.ts";
import { markBoardStopping } from "./pool/board-stop.ts";
import { log } from "./pool/pool-state.ts";
import { startingRunCount } from "./queue/queue-readopt.ts";
import { historySweep } from "./queue-store/history.ts";
import { readChoice } from "./read-routes.ts";
import { startOutageLines } from "./repeated-reads/board-reads.ts";
import { askClaude, retroSweep } from "./retro/retro-job.ts";
import { realOriginRun, warmOrigins } from "./reviewer-port/clone-repositories.ts";
import { doesStartReviewers } from "./reviewer-port/concern-states.ts";
import { loadReviewerGate } from "./reviewer-port/reviewer-port.ts";
import type { IsStopping, ScheduledRun, StopHints, SweepRun } from "./server.types.ts";
import type { BoardDependencies } from "./server/board-types.types.ts";
import type { createBoard } from "./server/create-board.ts";
import { REVIEW_START_MS, STALL_LOOK_MS, startFeedbackSweeps, TRACKER_MS } from "./server/feedback-sweeps.ts";
import { makeInstance } from "./server/instance.ts";
import type { Instance } from "./server/instance.types.ts";
import { liveIgnoreSeams, writeSearchIgnores } from "./server/search-ignore.ts";
import { CLOSES_WAIT_MS, STARTS_WAIT_MS, untilNoneStarting } from "./server/shutdown-wait.ts";
import { checkGhWrapperAtStart } from "./server/start-up-check.ts";
import { readTicketSettings } from "./settings/host-file-reading.ts";
import type { TicketSettings } from "./settings/index.types.ts";
import { claimantOf } from "./settings/instance-identity.ts";
import { REQUEST_THREAD } from "./thread-messages.ts";
import { idleBlockerSweep } from "./ticket-picking/idle-blockers.ts";
import { boardUnroutedWaits } from "./unrouted-waits/board.ts";
import type { WaitSweep } from "./unrouted-waits/sweep.types.ts";

export type { QueueListEntry, QueueView } from "./queue-view/queue-view.ts";
export type { HeldEntryView, QueueEntryView, RunDetailEntry } from "./queue-view/queue-view.types.ts";
export type { ConfigView, SavedChoice, WritersView } from "./read-routes.ts";
export { hasKey } from "./read-routes.ts";
export type { PickView, ProjectView, TicketsPageView, TicketView } from "./read-routes.types.ts";
export type { BoardDependencies } from "./server/board-types.types.ts";
export { createBoard } from "./server/create-board.ts";
export { FEEDBACK_MS, REVIEW_START_MS, STALL_LOOK_MS, startFeedbackSweeps, TRACKER_MS } from "./server/feedback-sweeps.ts";
export type { Sweeping } from "./server/feedback-sweeps.types.ts";
export type { QueueChildrenView } from "./server/queue-requests.types.ts";
export { STOPPED_BEFORE_QUEUEING } from "./server/queue-taken.ts";
export type { ChoiceView } from "./server/saved-choice.types.ts";
export { checkGhWrapperAtStart, runNodeProgram } from "./server/start-up-check.ts";

const TICK_MS = 30_000;

/**
 * It still takes `--no-open`, so a script that passes it keeps working.
 * The load is made first, so every synchronous spawn from start-up on is in `/api/health`'s ledger.
 * The HTTP server runs on the request thread, so the pool's synchronous calls hold no request.
 */
export async function serve(): Promise<void> {
  refuseUnknownFlags(["--no-open"], { entry: new URL("../commands/ticket-mode/server-cli.ts", import.meta.url).href, command: "atomaut ticket:serve" });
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

/**
 * Starts the jobserver with the stop signals already held: a signal that ends the process unhandled would drop the saves still waiting to be written (HEY-490).
 *
 * @param instance the instance to start
 */
export async function startStoppable(instance: Instance): Promise<void> {
  stopOnSignals(instance);
  await instance.jobserver.start();
}

/**
 * A second signal stops at once.
 *
 * @param instance the instance the signals stop
 */
function stopOnSignals(instance: Instance): void {
  const { live } = instance;
  process.on("exit", () => live.stopHints());
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => {
      if (live.isStopping) return void endNow(instance, signal);
      live.isStopping = true;
      markBoardStopping();
      void startsSettled(instance).finally(() => endNow(instance, signal));
    });
  }
}

/**
 * The request thread kills the checks it started before the instance ends, as its own exit handlers do not run when this thread exits.
 *
 * @param instance the instance to end
 * @param instance.live what holds the request thread
 * @param instance.jobserver the jobserver to close
 * @param signal the signal the exit code is made from
 */
async function endNow({ live, jobserver }: Instance, signal: "SIGINT" | "SIGTERM" | "SIGHUP"): Promise<void> {
  try {
    await Promise.all([live.thread?.stop(), jobserver.close()]);
  } finally {
    process.exit(128 + constants.signals[signal]);
  }
}

/**
 * The runs still starting are waited for first, since an instance that ends while a run's agent is not open leaves herdr nothing to list.
 *
 * @param instance the instance that stops
 * @param instance.board the board whose starts are ended and whose closes settle
 * @param instance.live what stops the change hints
 */
async function startsSettled({ board, live }: Instance): Promise<unknown> {
  live.stopHints();
  board.pool.endStarts?.();
  const left = await untilNoneStarting({ starting: () => startingRunCount(board.store.get()) });
  if (left > 0) log(`${left} run${left === 1 ? " was" : "s were"} still starting after ${STARTS_WAIT_MS / 1000} s, so the instance stops anyway`);
  return board.pool.settleCloses?.(CLOSES_WAIT_MS);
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

function startTimers(board: ReturnType<typeof createBoard>, dependencies: BoardDependencies, isStopping: IsStopping): void {
  setInterval(() => { void board.pool.tick(); }, intervalMs(process.env, "TICK_MS", TICK_MS));
  void board.pool.refreshTracker();
  setInterval(() => { if (!isStopping()) void board.pool.refreshTracker(); }, intervalMs(process.env, "TRACKER_MS", TRACKER_MS));
  startSweeps(board, dependencies, isStopping);
}

function startSweeps(board: ReturnType<typeof createBoard>, dependencies: BoardDependencies, isStopping: IsStopping): void {
  const unroutedWaits = unroutedWaitsOf(board, dependencies);
  startFeedbackSweeps(board.pool, scheduleSweep, { ...ticketSweeps(board, dependencies, unroutedWaits), ...recordSweeps(board, dependencies, isStopping) });
}

function scheduleSweep(run: ScheduledRun, ms: number): void {
  setInterval(run, intervalMs(process.env, overrideOf(ms), ms));
}

/** The setting that overrides the interval `ms` of a sweep. */
export function overrideOf(ms: number): string {
  const named = new Map([[REVIEW_START_MS, "REVIEW_START_MS"], [STALL_LOOK_MS, "STALL_LOOK_MS"], [CLONE_INSTALL_MS, "CLONE_INSTALL_MS"]]);
  return named.get(ms) ?? "FEEDBACK_MS";
}

function ticketSweeps(board: ReturnType<typeof createBoard>, dependencies: BoardDependencies, unroutedWaits: WaitSweep) {
  return {
    dependencyUpdates: dependencyUpdatesOf(board, dependencies, unroutedWaits), unroutedWaits: unroutedWaits.sweep, idleBlockers: idleBlockersOf(board, dependencies),
    idleFill: idleFillOf(board, dependencies), retro: retroOf(board, dependencies), operator: operatorOf(board.store.get, dependencies),
  };
}

function recordSweeps(board: ReturnType<typeof createBoard>, dependencies: BoardDependencies, isStopping: IsStopping) {
  const { settings } = dependencies;
  return {
    ciLedger: ciLedgerSweep({ path: ciDaysPath(settings.stateDir), queue: board.store.get, now: dependencies.now ?? Date.now }),
    history: historySweep({ store: board.store, ledgerPath: ciDaysPath(settings.stateDir), now: dependencies.now ?? Date.now }),
    cloneInstall: cloneInstallSweep({ clones: () => settings.clones, isStopping }),
  };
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

/**
 * An interval the load script and its tests shorten (A11-282): `ATOMAUT_<name>`, a whole number of ms, or `fallback` when it is absent or is not one. Not a host setting,
 * so the Settings page does not name it.
 *
 * @param environment the environment the override is read from
 * @param name the override's name, without its `ATOMAUT_` prefix
 * @param fallback the interval when the override is absent or is not a whole number
 */
export function intervalMs(environment: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const value = Number(environment[`ATOMAUT_${name}`]);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

/**
 * The daily retro's sweep over a board made by {@link createBoard} (A11-432): it reads the queue's run logs and asks `claude` without holding the loop. `serve` schedules it with the feedback sweeps.
 *
 * @param board the board whose store is read
 * @param dependencies the dependencies the board was made with
 */
export function retroOf(board: Pick<ReturnType<typeof createBoard>, "store">, dependencies: BoardDependencies): SweepRun {
  const { settings } = dependencies;
  return retroSweep({
    on: () => settings.lessons === true, stateDir: settings.stateDir, runLog: () => board.store.get().runLog ?? {}, ask: askClaude(realExecAsync, settings.stateDir),
    now: dependencies.now ?? Date.now, log,
  });
}

/**
 * The sweep over a ticket that holds queued runs back, is In Progress and has no run (A11-347), over a board made by {@link createBoard}: it completes the ticket whose pull requests all merged, one of them closing it, and queues
 * any other on the saved choice. `serve` schedules it with the feedback sweeps (`startFeedbackSweeps`).
 *
 * @param board the board's store and its queue add
 * @param dependencies the dependencies the board was made with
 */
export function idleBlockersOf(board: Pick<ReturnType<typeof createBoard>, "store" | "queueTickets">, dependencies: BoardDependencies): SweepRun {
  const { settings, source } = dependencies;
  return idleBlockerSweep({
    source, store: board.store, queueTickets: board.queueTickets, takenStates: settings.takenStates, claimant: () => claimantOf(settings),
    runChoice: () => { const { model, effort } = readChoice(dependencies.choicePath); return { model, effort }; }, log,
  });
}

/**
 * The idle fill's sweep (A11-559), over a board made by {@link createBoard}: free slots that have stayed free for more than 15 minutes with nothing queued able to start are filled from the tracker's ready tickets, by priority then age,
 * on the saved choice, within `tickets.idleFill.perDay` a UTC day. `serve` schedules it with the feedback sweeps (`startFeedbackSweeps`).
 * @param board the board's store, its one queue add and its pool
 * @param dependencies what the board was made with: the tracker, the settings, the clock, the saved choice's file and the pool's host reading
 */
export function idleFillOf(board: Pick<ReturnType<typeof createBoard>, "store" | "queueTickets" | "pool">, dependencies: BoardDependencies): SweepRun {
  const { settings, source } = dependencies;
  const host = dependencies.poolDeps?.load ?? (() => ({ load: loadavg()[0], cores: availableParallelism() }));
  return idleFillSweep({
    source, parked: () => parkedKeys(settings.stateDir), store: board.store, queueTickets: board.queueTickets, settings: () => settings.idleFill, ticketLabel: () => trackerLabelOf(settings), clones: () => Object.keys(settings.clones),
    takenStates: settings.takenStates, claimant: () => claimantOf(settings), host, held: () => (board.pool.held?.() ?? null) !== null || board.pool.holdsForPressure?.() === true, now: dependencies.now ?? Date.now, ledger: fileLedger(settings.stateDir),
    runChoice: () => { const { model, effort } = readChoice(dependencies.choicePath); return { model, effort }; },
    signals: idleFillSignals(settings.stateDir), log,
  });
}

/** Writes the idle fill's signals into `stateDirectory`, and gives back the landing of that write. */
const idleFillSignals = (stateDirectory: string): IdleFillDependencies["signals"] => (signals) => {
  setSignals(stateDirectory, "idle-fill", signals);
  return keptLanding(boardSignalsPath(stateDirectory));
};

/**
 * The label the tracker block names the instance's tickets by (`tickets.providers.tracker.ticketLabel`), or null when it names none.
 * @param settings the board's settings
 */
function trackerLabelOf(settings: TicketSettings): string | null {
  const label = settings.providers.blocks.tracker.settings.ticketLabel?.value;
  return typeof label === "string" && label.trim() !== "" ? label.trim() : null;
}

/**
 * The sweep for the health signal `unrouted-human-wait` (A11-461), over a board made by {@link createBoard}: it fires the signal for a wait on a person that names no item of the escalation list, and files, or comments on, the ticket of its kind. Its `requests`
 * go to the dependency sweep ({@link dependencyUpdatesOf}), which asks the writer for them. `serve` schedules `sweep` with the feedback sweeps.
 *
 * @param board the board whose store is read
 * @param dependencies the dependencies the board was made with
 */
export function unroutedWaitsOf(board: Pick<ReturnType<typeof createBoard>, "store">, dependencies: BoardDependencies): WaitSweep {
  return boardUnroutedWaits({ store: board.store, source: dependencies.source, queuePath: dependencies.queuePath, stateDir: dependencies.settings.stateDir, now: dependencies.now ?? Date.now });
}

/**
 * The sweep that turns a Dependabot major, or a group that stays red, into a ticket by the writer path (A11-255), over a board made by {@link createBoard}. `serve` schedules it with the feedback sweeps
 * (`startFeedbackSweeps`).
 *
 * @param board the board's store, its queue add and its wake
 * @param dependencies the dependencies the board was made with
 * @param waits the wait sweep whose requests this sweep also asks the writer for
 */
export function dependencyUpdatesOf(board: Pick<ReturnType<typeof createBoard>, "store" | "queueTickets" | "wake">, dependencies: BoardDependencies, waits?: Pick<WaitSweep, "requests">): SweepRun {
  const { settings, source, codeHost, queuePath, repositories } = dependencies;
  return boardDependencySweep({ settings, source, codeHost, queuePath, repositories, store: board.store, queueTickets: board.queueTickets, wake: board.wake, choice: () => readChoice(dependencies.choicePath), now: dependencies.now ?? Date.now, ...(waits !== undefined && { moreRequests: waits.requests }) });
}
