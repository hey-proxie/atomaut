#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: ticket:serve -- ticket mode's instance on 127.0.0.1: the queue, the pool of workers and their API, with no page. `ticket:ui` is the page
/**
 * The instance is the queue's one writer, and the pool runs in this process.
 * It binds 127.0.0.1, serves no page and answers only a request carrying its key, which is sent as `x-ticket-token`.
 * A `Host` that is not this server's is refused, which stops a DNS-rebinding page from reaching it.
 * A browser's cookie opens nothing here, and nothing secret goes in a URL.
 * The Linear key never leaves this process.
 */
import { createKeeper, type Keeper, type KeeperDeps } from "./accepted-writes/keeper.ts";
import { unwatched } from "./accepted-writes/scope.ts";
import { boardGuard } from "./missing-tickets/board.ts";
import { forgetMissing } from "./missing-tickets/post.ts";
import { existsSync, realpathSync, renameSync, writeFileSync, mkdirSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { availableParallelism, constants, homedir, loadavg } from "node:os";
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { attempt } from "../lib/attempt.ts";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { boardKey, boardKeyPath } from "./board-key.ts";
import { hasPlan } from "./board-view/view-types-and-filters.ts";
import { readOrNull } from "../install/paths.ts";
import { effectiveTerminal, localTerminalPort } from "../install/terminal.ts";
import { mintTerminalCode, type TerminalMint } from "./terminal-pair.ts";
import { activatePlugins, realPluginDeps } from "../plugins/active.ts";
import { defaultCatalog } from "../plugins/registry.ts";
import { AnswerNotDelivered, createPool, startsReviewers, type PoolDeps } from "./pool.ts";
import { decisionWritingRoute, writesDecisions } from "./decision-writing-route.ts";
import { boardWrites } from "./person-writes.ts";
import { type McpRouteDeps, mcpRoutes } from "./mcp-routes.ts";
import { releaseWait } from "./queue/queue-blocker-wait.ts";
import type { QueuedWritten } from "./pool-context.ts";
import { repoHoldRoute } from "./repo-holds/release-route.ts";
import { moveRoute, type MoveRequest, type MoveRouteDeps } from "./repo-holds/move-route.ts";
import { fileOnOwningBoard, movedRepoNamed, owningBoardDeps, type OwningBoardDeps } from "./repo-holds/owning-board.ts";
import { gateReviewJudge, loadReviewerGate, reviewedRepositoriesOf, warmOrigins } from "./reviewer-port.ts";
import { reviewingBeforeActivation } from "../plugins/reviewing-helpers.ts";
import { defaultHerdr } from "./pool-herdr.ts";
import { log } from "./pool-state.ts";
import { defaultDrainStore, updateNoteOf } from "./pool-drain.ts";
import { runningToolVersion, toolDir } from "../install/tool-versions.ts";
import { nextVersion, toolFolderReads } from "./update-next.ts";
import { inWork, takenRefusal, takenState } from "./pick-taken.ts";
import { countFix, interventionsView, type InterventionsView } from "./queue/interventions.ts";
import { queueOnChoice, type QueuedChoice } from "./queue/queue-rechoose.ts";
import { markQueuedBy, type QueuedOrigin } from "./queue/run-log.ts";
import { amend, childOrder, enqueue, find, type PlanFirst, type Queue, type RunChoice, type WriterRun } from "./queue/queue-entries-and-outcomes.ts";
import type { QueueAfter } from "./queue/queue-after-writing.ts";
import { WRITER_REQUEST_CHARS } from "./writer-limits.ts";
import { loadLedger } from "./board-filing/ledger.ts";
import { agentName, freshId, queueAgentWriterRequest } from "./board-filing/writer-requests.ts";
import { askedAgain } from "./failed-retry.ts";
import { type Placement, placementOf } from "./writer-placement.ts";
import { approve, queuePublish, setMax, pauseQueue, resumeQueue, startAnyway } from "./queue/queue-transitions.ts";
import { dismissFinishedWriters, dismissWriter, queueWriter, writerOf } from "./queue.ts";
import { claimantOf, hostFilePath, plansInBatches, readTicketSettings, type TicketSettings } from "./settings.ts";
import { EFFORTS, MODELS } from "./settings-read.ts";
import type { View } from "./settings-view.ts";
import { type Change, type EditFile, previewEdit, restoreBackup, saveEdit } from "./settings-edit.ts";
import { type PluginsApi, pluginsApi, type PluginsSeam } from "./plugins-api.ts";
import { PluginCommandRefusal } from "../plugins/manage.ts";
import { SecretRefusal } from "./secrets.ts";
import { isObject } from "./json-value.ts";
import type { Json } from "./local-http.ts";
import type { Ticket, TicketSource } from "./source.ts";
import type { CodeHost } from "../plugins/contracts/code-host.ts";
import type { Exposure } from "../plugins/contracts/exposure.ts";
import { liveServeCheck } from "./pool-exposure.ts";
import { hostFileReadable } from "./host-file-check.ts";
import { pageAddressOf } from "./page-address-route.ts";
import { paneInputRoute } from "./pane-input-route.ts";
import { liveHostAlertReads } from "./host-alerts.ts";
import { liveMemorySeams } from "./host-memory/reading.ts";
import { BoardLoad } from "./board-load/board-load.ts";
import { liveAutoUpdateSeams } from "./auto-update-watch/reads.ts";
import { liveUnitsDownSeams } from "./units-down/live.ts";
import { liveUsageSeams } from "./board-load/usage.ts";
import type { HostView } from "./host-pressure/admission.ts";
import type { Sample } from "./host-pressure/sample.ts";
import { heldLoad, type PressureState } from "./host-pressure/state.ts";
import { fleetWatch } from "./host-pressure/fleet-drivers.ts";
import { Relief } from "./host-pressure/relief.ts";
import { liveProcessReads, signalProcess } from "./host-pressure/run-processes.ts";
import { PressureWatch } from "./host-pressure/watch.ts";
import { liveIgnoreSeams, writeSearchIgnores } from "./search-ignore.ts";
import { budgetRoute, type BudgetView } from "./budget-route.ts";
import type { KeySource } from "./host-pressure/run-keys.ts";
import { Jobserver, unitOfProcess } from "./jobserver/service.ts";
import { defaultHostDeps, type PressureRead, pressureRead, readHost } from "./host-route.ts";
import { privateBase } from "../private-tmp.ts";
import { LEGACY_TMP_ROOT } from "./legacy-tmp.ts";
import { liveProcessSeams, liveScopeSeams } from "./run-scope/live.ts";
import { PRIORITIES } from "./writer.ts";
import { sectionsNeeded } from "./open-decisions.ts";
import { ciDaysPath } from "./ci-spend/ledger.ts";
import { ciLedgerSweep } from "./ci-spend/ledger-sweep.ts";
import { CLONE_INSTALL_MS, cloneInstallSweep } from "./clone-install/sweep.ts";
import { boardDependencySweep } from "./dependency-updates/board.ts";
import { idleBlockerSweep } from "./idle-blockers.ts";
import { idleFillSweep } from "./idle-fill/sweep.ts";
import { liveClaudeLoginReads } from "./claude-login.ts";
import { fileLedger } from "./idle-fill/ledger.ts";
import { setSignals } from "./board-signals/store.ts";
import { askClaude, retroSweep } from "./retro/retro-job.ts";
import { lessonsRoute } from "./retro/lessons-route.ts";
import { operatorOf } from "./operator/sweep.ts";
import { realExecAsync } from "../plugins/real-seams.ts";
import { afterMergeRoute } from "./after-merge/route.ts";
import { sessionAnswerRoute } from "./session-answers.ts";
import { sessionAsksRoute } from "./session-asks.ts";
import { boardSignalsRoute } from "./board-signals/route.ts";
import { findingKeys, parkedKeys } from "./board-filing/descent/chains.ts";
import { filingsRoute } from "./board-filing/route.ts";
import { noteFiled, noteQueued, noteRefused } from "./tracker-upkeep/sweep.ts";
import { filingRoom } from "./tracker-upkeep/filing-room.ts";
import { loadUpkeep, recentlyArchivedIn } from "./tracker-upkeep/state.ts";
import { boardUnroutedWaits, type WaitSweep } from "./unrouted-waits/board.ts";
import { startHealth } from "./health-route.ts";
import { CLOSES_WAIT_MS, STARTS_WAIT_MS, untilNoneStarting } from "./shutdown-wait.ts";
import { startingRunCount } from "./queue/queue-readopt.ts";
import { instanceReadiness, type Readiness, type ReadinessDeps } from "./readiness.ts";
import { answerKeyed, holdsRun, plansOf, readChoice, type ReadBoard, readinessAnswer, readRoute, type SavedChoice, terminalRunFor, trackerReads, writersViewOf } from "./read-routes.ts";
import { queueView, type QueueView } from "./queue-view.ts";
import { startBoardThread } from "./board-thread.ts";
import { startChangeHints } from "./change-hints/start.ts";
import { sourceBook, type SourceBook } from "./change-hints/source-book.ts";
import { declaredRepositories } from "./change-hints/declared.ts";
import { startExitCode } from "./start-exit.ts";
import { openQueueFiles } from "./queue-store/files.ts";
import { historySweep } from "./queue-store/history.ts";
import { createQueueStore, flushAtExit, onceSaved } from "./queue-store/store.ts";
import { REQUEST_THREAD } from "./thread-messages.ts";
import { toolVersionOf } from "../plugins/health-read.ts";
import { agentOrgVersionDefault } from "./plugin-contract.ts";
import { servedFigures } from "./reliability/served.ts";

export type { QueueEntryView, QueueListEntry, QueueView, RunDetailEntry } from "./queue-view.ts";
export { holdsKey, type ConfigView, type PickView, type ProjectView, type SavedChoice, type TicketsPageView, type TicketView, type WritersView } from "./read-routes.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const BIN = join(HERE, "..", "bin.ts");
const TICK_MS = 30_000;
/** How often the tracker is asked whether finished runs' tickets are done. A merge is not urgent news, and every read is a Linear request. */
export const TRACKER_MS = 120_000;
/** How often the open pull requests of runs Ready to merge are read for new feedback. Each is one GitHub request per pull request. */
export const FEEDBACK_MS = 180_000;
/**
 * How often the open pull requests are looked at for a head whose checks have gone green and that has no review (A11-306). The first review starts at the first look that reads the head's checks green, so this is the longest
 * the board leaves a green head unreviewed: well inside the 2 minutes it is to start within (`REVIEW_START_LIMIT_MS`), where the feedback cadence above left up to 3 minutes. `ATOMAUT_REVIEW_START_MS` shortens it for the load script, as `ATOMAUT_FEEDBACK_MS` does the rest.
 */
export const REVIEW_START_MS = 60_000;

/** How long herdr web ui may take to mint a terminal pairing code before the link goes out plain (A11-93). */
const TERMINAL_PAIR_MS = 5_000;

export type BoardDeps = Readonly<{
  /** The waits and limits of the writes answered "not yet" (HEY-272), which a test shortens. */
  writeLimits?: Pick<KeeperDeps, "waitsMs" | "searchPauseMs" | "giveUpMs" | "heldMs">;
  settings: TicketSettings;
  source: TicketSource;
  /** The enabled code host plugin's implementation, which the pool reads every pull request through (A11-160). */
  codeHost: CodeHost;
  key: string;
  /** The host file the Settings page reads, fresh on each request: `ATOMAUT_HOST`'s file when unset. */
  hostPath?: string;
  queuePath: string;
  choicePath: string;
  pool?: Sweeping<Pick<ReturnType<typeof createPool>, "tick" | "stop" | "close" | "dismiss" | "remove" | "respond" | "reconcile" | "ensureSession" | "refreshTracker" | "watchFeedback" | "releaseReviewers" | "retargetStacked" | "rebaseStacked" | "applyEdit" | "discardEdit" | "stopWriterRun" | "reviewNewHeads"> & Partial<Pick<ReturnType<typeof createPool>, "retry" | "cloneMissing" | "startGreenReviewers" | "recoverStalledReviewers" | "keepRunsCapped" | "holdStart" | "held" | "figures" | "endStarts" | "settleCloses" | "hostAlerts" | "pullReviews" | "claimWarning" | "holdsForPressure" | "heldForFit" | "reviewerRunKeys" | "hintedReads" | "phaseOfRun" | "waitsOnFleetJob" | "tellRun" | "noteCommandStopped" | "talk" | "reviewerState" | "answer" | "readPane" | "typeIntoPane" | "review">>>;
  poolDeps?: Omit<PoolDeps, "settings" | "source" | "codeHost" | "hook">;
  now?: () => number;
  /**
   * The enabled exposure plugin (A11-162), which says the name this machine answers to and the terminal's address under it. Only the terminal's address and its pairing ask, and an
   * exposure that serves nothing (`local`) is never asked for a name.
   */
  exposure?: Exposure;
  /** The worker terminal's pairing code, minted for a paired browser following a worker link (A11-93). Default: herdr web ui's own, on loopback. */
  mintTerminal?: () => Promise<TerminalMint>;
  /** The repositories (`owner/name`) whose Dependabot pull requests become tickets (A11-255): the ones the reviewer gate names, unless a test names its own. */
  repositories?: () => readonly string[];
  /** The version this instance runs (A11-169): `TOOL_ROOT`'s own when absent, and null for a test that names none. */
  version?: string | null;
  /** The version an `atomaut update` is moving this instance to, while it is moving (A11-217): the tool folder's own when absent, and null for a test that names none. */
  next?: () => string | null;
  /** What the Settings page's Plugins section reads and runs through (A11-163): the real catalog, loader and programs unless a test replaces them. */
  plugins?: PluginsSeam;
  /** Whether the plugins' checks start when the board is made, so the first page read finds them (A11-270): `serve` sets it; a test's board starts none. */
  warmPlugins?: boolean;
  /** What `/api/health` answers (A11-282): the loop's delay and the spawns that held it, or the request thread's view of both threads. Absent, the route is not served, as on an instance from before it. */
  health?: () => unknown;
  /** What `/api/budget` answers (HEY-143): the jobserver's budget and leases. Absent, the route is not served. */
  budget?: () => BudgetView;
  /** What `/api/host` says of the host's pressure (HEY-143). Absent, it says nothing of it. */
  pressure?: () => PressureRead;
  /** Told the queue after every change to it: the board thread posts the request thread a snapshot (A11-282). */
  queueChanged?: (queue: Queue) => void;
  /** How a ticket's readiness is asked of the model (A11-443): a headless `claude` on the cheap model unless a test names its own. */
  askReadiness?: ReadinessDeps["ask"];
}>;

/**
 * A rule that also accepts "", which clears the part: the host file's value is in force again.
 *
 * @param check the rule a non-empty value is held to
 */
const clearable = (check: (value: string) => void) => (value: string) => { if (value !== "") check(value); };

/** Each part of the saved choice, with the rule its value is held to. The writer's parts may be cleared. */
const CHOICE_PARTS: Readonly<Record<keyof SavedChoice, (value: string) => void>> = {
  model: checkModel, effort: checkEffort, planModel: checkModel, planEffort: checkEffort,
  writerModel: clearable(checkModel), writerEffort: clearable(checkEffort),
};

const TICKET_KEY = /^[A-Za-z][A-Za-z0-9]*-\d+$/;

/** What the routes act on: the reads' board (`read-routes.ts`), with the seams, the queue's store and pool as the writes take them, and the functions that make a queue change. */
type Board = ReadBoard & Readonly<{
  deps: BoardDeps;
  store: { get: () => Queue; set: (next: Queue) => void };
  pool: NonNullable<BoardDeps["pool"]>;
  now: () => number;
  wake: () => void;
  queueTickets: (tickets: readonly Ticket[], choice: RunChoice, options: { plan: boolean; again?: boolean; keepExisting?: boolean; origin?: QueuedOrigin }) => readonly QueuedChoice[];
  plugins: PluginsApi;
  readiness: Readiness;
}>;

/** What `/api/choice` answers: the choice as saved. */
export type ChoiceView = Readonly<{ choice: SavedChoice }>;

/** What `/api/queue-children` answers: the queue after, the keys it queued, and a note on any it left out or ordered by identifier, or null. */
export type QueueChildrenView = Readonly<{ queue: QueueView; keys: readonly string[]; note: string | null }>;

/** A queue route's answer when it refuses: the status and the sentence. */
type Refusal = Readonly<{ status: number; error: string }>;

/** What {@link refuseTaken} found: the refusal, or null, and the tickets to queue, each the tracker's copy where the check read it again. */
type TakenCheck = Readonly<{ refusal: Refusal | null; tickets: readonly Ticket[] }>;

/**
 * The 503 a queue route answers with when the tracker cannot say who holds a ticket.
 *
 * @param key the ticket whose holder could not be read
 * @param err the error the tracker failed with
 */
const unreadable = (key: string, err: unknown): Refusal => ({ status: 503, error: `could not ask the tracker who holds ${key}: ${String((err as Error)?.message ?? err)}` });

/** What a stopped request's queueing answers (A11-420): it queues nothing. */
export const STOPPED_BEFORE_QUEUEING = "the request was stopped on the board before its tickets were queued";

/** What `POST /api/writer`'s `after` may be (A11-420): leave the tickets in the backlog, the default, or queue them once the run ends cleanly. */
const AFTER_WRITING = ["backlog", "queue"] as const;

/**
 * The child's program (A11-84): activate the code host plugin (the wrapper is its), load the host module and run the start-up check of the routing wrapper. A process boundary keeps the gate's closure out of this instance, as
 * `work-gate.ts` does for `host:check`, and a host the module cannot load on (no declaration of its project) is one line on stderr, never a stack: the instance starts anyway.
 */
const STARTUP_PROGRAM = `import(${JSON.stringify(new URL("../plugins/activate-host.ts", import.meta.url).href)})`
  + ".then((activation) => activation.activateCodeHost())"
  + `.then(() => import(${JSON.stringify(new URL("../host-units/gh-wrapper-and-notes.ts", import.meta.url).href)}))`
  + ".then((host) => host.startupGhWrapper())"
  + ".catch((cause) => { process.stderr.write(`ERROR gh wrapper: cannot be checked (${String(cause?.message ?? cause).split(\"\\n\")[0]})\\n`); });";

const runStartupProgram = (program: string): Promise<{ status: number | null; error?: Error }> => runNodeProgram(program, 120_000);

/**
 * Runs `program` as a module in a child of this Node, and answers how it ended. Not a synchronous spawn, so the board thread's loop is not held while the child works. Never rejects.
 *
 * @param program the module source the child runs
 * @param timeoutMs how long the child may run, in milliseconds
 */
export function runNodeProgram(program: string, timeoutMs: number): Promise<{ status: number | null; error?: Error }> {
  return new Promise((done) => {
    try {
      const child = spawn(process.execPath, ["--input-type=module", "-e", program], { stdio: ["ignore", "inherit", "inherit"], timeout: timeoutMs });
      child.once("error", (error) => done({ status: null, error }));
      child.once("close", (status, signal) => done(signal === null ? { status } : { status: null, error: new Error(`the check was ended by ${signal} (it is given ${timeoutMs / 1000} s)`) }));
    } catch (error) {
      done({ status: null, error: error instanceof Error ? error : new Error(String(error)) });
    }
  });
}

/** The pool's sweeps answer a promise (A11-356: they wait on the code host's reads), and a stand-in that does the work at once answers none: the server waits for whichever it is given. */
export type Sweeping<P> = { [K in keyof P]: K extends "watchFeedback" | "releaseReviewers" | "retargetStacked" | "reviewNewHeads" | "startGreenReviewers" | "recoverStalledReviewers" ? (() => void | Promise<void>) | Extract<P[K], undefined> : P[K] };

/**
 * It still takes `--no-open`, so a script that passes it keeps working.
 * The load is made first, so every synchronous spawn from start-up on is in `/api/health`'s ledger.
 * The reviewer gate loads before the pool is made, because the pool reads it (`reviewer-port.ts`).
 * The reviewer's `load()` returns its refusal rather than throwing it, since the pool asks it why it cannot start here.
 * The reliability watches read the figures `/api/health` serves, and their reader is pointed at the board only once the board is made, as the pool is made inside it.
 * A queue change before the request thread starts is in its first snapshot, which is why `thread?.queueChanged()` is optional.
 * The request thread kills the checks it started before the instance ends, as its own exit handlers do not run when this thread exits.
 * The runs still starting are waited for first, since an instance that ends while a run's agent is not open leaves herdr nothing to list. A second signal stops at once.
 * The HTTP server runs on the request thread, so the pool's synchronous calls hold no request.
 */
async function serve(): Promise<void> {
  refuseUnknownFlags(["--no-open"], { entry: import.meta.url, command: "atomaut ticket:serve" });
  const load = new BoardLoad(liveUsageSeams());
  const health = startHealth("ticket:serve", load);
  const settings = readTicketSettings();
  writeSearchIgnores(settings, liveIgnoreSeams((line) => void process.stderr.write(`ticket:serve: ${line}\n`)));
  if (startsReviewers(settings) || settings.reviewerRequired) await loadReviewerGate();
  await checkGhWrapperAtStart();
  const reviewerHeads = new Map<string, string>();
  const reviewerSeen = new Map<string, number>();
  const { reviewing, activated } = reviewingBeforeActivation({ session: settings.herdrSession, run: defaultHerdr, clones: settings.clones, instance: claimantOf(settings), heads: reviewerHeads, seen: reviewerSeen, tmpBase: privateBase() });
  const active = await activatePlugins(settings.providers, defaultCatalog(), realPluginDeps({ env: process.env, stateDir: settings.stateDir, pick: settings.pick, clones: settings.clones, review: gateReviewJudge, reviewing, recordCalls: true }));
  activated(active);
  const source = active.tracker();
  const codeHost = active.codeHost();
  const publisher = active.publisher() ?? undefined;
  const reviewer = active.reviewer() ?? undefined;
  if (reviewer !== undefined && startsReviewers(settings)) await reviewer.load();
  const key = boardKey(boardKeyPath(settings.stateDir));
  const dir = join(settings.stateDir, "tickets");
  const paths = { queuePath: join(dir, "queue.json"), choicePath: join(dir, "choice.json") };
  let thread: ReturnType<typeof startBoardThread> | null = null;
  const served = servedFigures();
  const savedChoice = (): RunChoice => { const { model, effort } = readChoice(paths.choicePath); return { model, effort }; };
  const { jobserver, relief } = pressureGuardOf(settings.stateDir, () => board, { keys: () => ({ queue: board.store.get(), clones: Object.keys(settings.clones), plans: settings.planner !== null }), fleetCommand: () => settings.fleetCommand, load });
  const hostView = (): HostView => jobserver.hostView();
  const pressure = (): PressureRead => pressureRead({ ...hostView(), share: load.view().share, held: board.pool.heldForFit?.() ?? [], frozen: relief.frozen() });
  const boardDeps: BoardDeps = { settings, source, codeHost, key, ...paths, exposure: active.exposure(), queueChanged: () => thread?.queueChanged(), budget: () => jobserver.view(), pressure,
    poolDeps: { ...(publisher === undefined ? {} : { publisher }), ...(reviewer === undefined ? {} : { reviewer }), reviewerHeads, reviewerSeen, serveCheck: liveServeCheck, hostAlertReads: liveHostAlertReads(), claudeLoginReads: liveClaudeLoginReads(), privateTmpBase: privateBase(), legacyTmp: { root: LEGACY_TMP_ROOT }, runScopes: liveScopeSeams(), hostFileReadable, strayProcesses: liveProcessSeams(), hostView, boardLoad: () => load.view(), autoUpdate: liveAutoUpdateSeams(), unitsDown: liveUnitsDownSeams(),
      load: () => heldLoad({ load: loadavg()[0]!, cores: availableParallelism() }, hostView().state),
      healthFigures: served.read, runChoice: savedChoice } };
  const board = createBoard(boardDeps);
  flushAtExit(board.store, log);
  served.pointAt(board, health.view, Date.now() - process.uptime() * 1000);
  await jobserver.start();
  let stopping = false;
  let stopHints = (): void => undefined;
  process.on("exit", () => stopHints());
  const endNow = (signal: "SIGINT" | "SIGTERM" | "SIGHUP"): Promise<void> => Promise.all([thread?.stop(), jobserver.close()]).then(() => {}).finally(() => process.exit(128 + constants.signals[signal]));
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => {
      if (stopping) return void endNow(signal);
      stopping = true;
      stopHints();
      board.pool.endStarts?.();
      void untilNoneStarting({ starting: () => startingRunCount(board.store.get()) })
        .then((left) => { if (left > 0) process.stderr.write(`ticket:serve: ${left} run${left === 1 ? " was" : "s were"} still starting after ${STARTS_WAIT_MS / 1000} s, so the instance stops anyway\n`); })
        .then(() => board.pool.settleCloses?.(CLOSES_WAIT_MS))
        .finally(() => endNow(signal));
    });
  }
  await board.pool.ensureSession();
  await board.pool.reconcile();
  health.counting(() => codeHost.readCallCounts?.() ?? null);
  const sources = sourceBookOf(settings);
  thread = startBoardThread({ board, health: health.view, terminal: settings.terminal, budgetWaits: () => jobserver.waiting(), eventSources: sources.rows,
    data: { role: REQUEST_THREAD, settings, key, claimant: claimantOf(settings), paths, toolVersion: toolVersionOf(), agentOrgVersion: agentOrgVersionDefault() },
    start: (workerData) => new Worker(new URL("./request-thread.ts", import.meta.url), { workerData }),
    listening: (port) => {
      board.resumeWrites();
      process.stdout.write(`ticket mode instance: 127.0.0.1:${port}, which serves no page\n  open the board: atomaut ticket:ui\n`
        + `  watch the workers: herdr session attach ${settings.herdrSession}\n  worktrees under ${settings.worktreeRoot}\n`);
    } });
  setInterval(() => { void board.pool.tick(); }, intervalMs(process.env, "TICK_MS", TICK_MS));
  void board.pool.refreshTracker();
  setInterval(() => { void board.pool.refreshTracker(); }, intervalMs(process.env, "TRACKER_MS", TRACKER_MS));
  const unroutedWaits = unroutedWaitsOf(board, boardDeps);
  startFeedbackSweeps(board.pool, (run, ms) => { setInterval(run, intervalMs(process.env, ms === REVIEW_START_MS ? "REVIEW_START_MS" : ms === CLONE_INSTALL_MS ? "CLONE_INSTALL_MS" : "FEEDBACK_MS", ms)); }, { dependencyUpdates: dependencyUpdatesOf(board, boardDeps, unroutedWaits), unroutedWaits: unroutedWaits.sweep, idleBlockers: idleBlockersOf(board, boardDeps), idleFill: idleFillOf(board, boardDeps), retro: retroOf(board, boardDeps), operator: operatorOf(boardDeps),
    ciLedger: ciLedgerSweep({ path: ciDaysPath(settings.stateDir), queue: board.store.get, now: boardDeps.now ?? Date.now }),
    history: historySweep({ store: board.store, ledgerPath: ciDaysPath(settings.stateDir), now: boardDeps.now ?? Date.now }),
    cloneInstall: cloneInstallSweep({ clones: () => settings.clones }) });
  stopHints = await startHintsBesideTimers(board.pool, settings.stateDir, sources);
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
  return sourceBook({ clones, settings: eventSources, stateDir, origins: (cloned) => warmOrigins(cloned), declared: declaredRepositories, log: (line) => void process.stderr.write(`ticket:serve: ${line}\n`) });
}

/**
 * Beside the timers, never instead of them: a delivery the host's receiver stored, or an event `gh event listen` prints, has its pull request read at once (HEY-287). Answers what stops the sources, whose listeners are processes of the board's own and end with it.
 *
 * @param pool the board's pool
 * @param stateDir the board's state directory
 * @param book where each repository's source is kept
 */
async function startHintsBesideTimers(pool: ReturnType<typeof createBoard>["pool"], stateDir: string, book: SourceBook): Promise<() => void> {
  const reads = pool.hintedReads?.();
  if (reads === undefined) return () => undefined;
  return startChangeHints({ env: process.env, stateDir, reads, book, log: (line) => void process.stderr.write(`ticket:serve: ${line}\n`) });
}

/**
 * The instance's jobserver and the pressure guard it hands each look to (HEY-143), for the state at `stateDir`. `board` gives the board once it is made, and `keys` what runs are named by.
 *
 * @param stateDir the board's state directory
 * @param board the board, once it is made
 * @param named what runs are named by, and where the fleet client's argv is read
 * @param named.keys what runs are named by
 * @param named.load the board's own load, which says what of the host's stalls the board causes itself (HEY-274)
 * @param named.fleetCommand the argv of the fleet client (`tickets.fleetCommand`), which marks a run that drives the fleet
 */
function pressureGuardOf(stateDir: string, board: () => ReturnType<typeof createBoard>, named: Readonly<{ keys: () => Omit<KeySource, "reviewers">; fleetCommand: () => readonly string[]; load: BoardLoad }>): Readonly<{ jobserver: Jobserver; relief: Relief }> {
  const log = (line: string): void => void process.stderr.write(`ticket:serve: ${line}\n`);
  const relief = new Relief({ stateDir, log, sliceDir: liveMemorySeams().sliceDir, write: (path, text) => writeFile(path, text), ownUnit: unitOfProcess(process.pid),
    phaseOf: (unit) => board().pool.phaseOfRun?.(unit) ?? null, tell: (unit, text) => void board().pool.tellRun?.(unit, text),
    fleet: fleetWatch({ processes: liveProcessReads(liveMemorySeams().sliceDir).processes, fleetCommand: named.fleetCommand, waitsOnJob: (unit) => board().pool.waitsOnFleetJob?.(unit) ?? false, now: Date.now }) });
  const watch = pressureWatchOf({ stateDir, log, relief, board });
  const jobserver = new Jobserver({ stateDir, log, keys: () => ({ ...named.keys(), reviewers: board().pool.reviewerRunKeys?.() }),
    own: () => named.load.look(),
    onSample: (sample, state) => afterLook({ relief, watch, load: named.load }, sample, state) });
  return { jobserver, relief };
}

/** What each look at the host is handed to: the board's load, which keeps the stalls it caused, and the two guards. */
type LookedOn = Readonly<{ relief: Relief; watch: PressureWatch; load: BoardLoad }>;

/** Hand a look at the host, `sample` judged `state`, to each of `parts`. */
async function afterLook(parts: LookedOn, sample: Sample, state: PressureState | null): Promise<void> {
  const setAside = state?.setAside ?? [];
  parts.load.noteSetAside(setAside, sample.at);
  await parts.relief.onSample(sample, state);
  await parts.watch.onSample(sample, setAside);
}

/**
 * The pressure watch (HEY-159) over the instance's seams: the board's held starts, the runs' processes as `/proc` shows them, and the signals to send to one.
 *
 * @param parts what the watch is made from
 * @param parts.stateDir the board's state directory, where its signals are written
 * @param parts.log where the watch says what it did
 * @param parts.relief the relief, which says which runs are frozen
 * @param parts.board the board, once it is made
 */
function pressureWatchOf({ stateDir, log, relief, board }: Readonly<{ stateDir: string; log: (line: string) => void; relief: Relief; board: () => ReturnType<typeof createBoard> }>): PressureWatch {
  return new PressureWatch({
    stateDir, log, ...liveProcessReads(liveMemorySeams().sliceDir), signal: signalProcess,
    held: () => heldStarts(board),
    frozen: () => relief.frozen().map(({ unit }) => unit),
    stopped: (unit, body) => board().pool.noteCommandStopped?.(unit, body),
    tell: (unit, text) => void board().pool.tellRun?.(unit, text),
  });
}

/**
 * How many starts wait on the host, or none before the board is made.
 *
 * @param board the board, once it is made
 */
function heldStarts(board: () => ReturnType<typeof createBoard>): number {
  const read = attempt(() => board().pool.heldForFit?.().length ?? 0);
  return read.ok ? read.value : 0;
}

/**
 * An interval the load script and its tests shorten (A11-282): `ATOMAUT_<name>`, a whole number of ms, or `fallback` when it is absent or is not one. Not a host setting,
 * so the Settings page does not name it.
 *
 * @param env the environment the override is read from
 * @param name the override's name, without its `ATOMAUT_` prefix
 * @param fallback the interval when the override is absent or is not a whole number
 */
export function intervalMs(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const value = Number(env[`ATOMAUT_${name}`]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

/**
 * The sweeps the server runs on the feedback cadence, each on its own timer (A11-106): one that throws is said, and the others still run on theirs.
 * The release sweep is its own, since `watchFeedback` returns early when no run is watched, and a merged run is no longer watched.
 * Retargeting and reviewing new heads do not wait for a watched run. A missing clone is cloned, so a plan or a worker that names its repository finds it.
 * The green heads' review sweep runs on its own minute, since the wait between a green head and its review is the reviewer's start waiting for a sweep.
 * A sweep is not started over itself, since it waits on the code host's reads and can still be running at its next turn.
 * `every` is what schedules a sweep, which `serve` passes `setInterval` for, so a test sees each sweep and its interval without a timer.
 *
 * @param pool the pool whose sweeps run
 * @param every schedules a sweep at its interval, in ms
 * @param board the board's own sweeps, each absent when its feature is off
 * @param board.dependencyUpdates turns the Dependabot pull requests into tickets
 * @param board.unroutedWaits reads the waits on a person that no escalation item names
 * @param board.idleBlockers completes or queues the tickets that hold queued runs back
 * @param board.idleFill fills the idle slots from the ready backlog
 * @param board.retro writes the daily lessons
 * @param board.operator runs the operator's sweep
 * @param board.ciLedger writes the CI ledger
 * @param board.history cuts the history the ledger has not counted
 * @param board.cloneInstall refreshes the clones' installs
 */
export function startFeedbackSweeps(pool: Sweeping<Pick<ReturnType<typeof createPool>, "watchFeedback" | "releaseReviewers" | "retargetStacked" | "rebaseStacked" | "reviewNewHeads"> & Partial<Pick<ReturnType<typeof createPool>, "startGreenReviewers" | "recoverStalledReviewers" | "cloneMissing" | "keepRunsCapped">>>,
  every: (run: () => void, ms: number) => unknown, board: { dependencyUpdates?: () => void | Promise<void>; unroutedWaits?: () => void | Promise<void>; idleBlockers?: () => void | Promise<void>; idleFill?: () => void | Promise<void>; retro?: () => void | Promise<void>; operator?: () => void | Promise<void>; ciLedger?: () => void; history?: () => void; cloneInstall?: () => void | Promise<void> } = {}): void {
  const sweeps: { sweep: () => unknown; failure: string; ms?: number }[] = [
    { sweep: () => pool.watchFeedback(), failure: "the pull requests' feedback could not be read" },
    { sweep: () => pool.releaseReviewers(), failure: "the reviewers of merged or closed pull requests could not be released" },
    { sweep: () => pool.retargetStacked(), failure: "the stacked pull requests' bases could not be checked" },
    { sweep: () => pool.rebaseStacked(), failure: "the stacked branches could not be rebased" },
    { sweep: () => pool.reviewNewHeads(), failure: "the reviewers of open pull requests could not be started" },
    ...(pool.cloneMissing === undefined ? [] : [{ sweep: () => pool.cloneMissing?.(), failure: "the organisation's repositories could not be cloned" }]),
    ...(pool.startGreenReviewers === undefined ? [] : [{ sweep: () => pool.startGreenReviewers?.(), failure: "the reviewers of green pull requests could not be started", ms: REVIEW_START_MS }]),
    ...stalledReviewerSweeps(pool),
    ...(pool.keepRunsCapped === undefined ? [] : [{ sweep: () => pool.keepRunsCapped?.(), failure: "the panes' run scopes and OOM scores could not be checked", ms: REVIEW_START_MS }]),
    ...(board.dependencyUpdates === undefined ? [] : [{ sweep: board.dependencyUpdates, failure: "the dependency updates could not be turned into tickets" }]),
    ...(board.unroutedWaits === undefined ? [] : [{ sweep: board.unroutedWaits, failure: "the waits on a person that no item of the escalation list names could not be read" }]),
    ...(board.idleBlockers === undefined ? [] : [{ sweep: board.idleBlockers, failure: "the tickets that hold queued runs back with no run could not be completed or queued" }]),
    ...(board.idleFill === undefined ? [] : [{ sweep: board.idleFill, failure: "the idle slots could not be filled from the ready backlog" }]),
    ...(board.retro === undefined ? [] : [{ sweep: board.retro, failure: "the daily retro could not write the lessons" }]),
    ...(board.operator === undefined ? [] : [{ sweep: board.operator, failure: "the operator run could not read the board or its ledger" }]),
    ...ledgerSweeps(board),
    ...(board.cloneInstall === undefined ? [] : [{ sweep: board.cloneInstall, failure: "the clones' installs could not be refreshed", ms: CLONE_INSTALL_MS }]),
  ];
  const said = (failure: string, err: unknown) => process.stderr.write(`ticket:serve: ${failure}: ${String((err as Error)?.message ?? err)}\n`);
  for (const { sweep, failure, ms = FEEDBACK_MS } of sweeps) {
    let running = false;
    every(() => {
      if (running) return;
      try {
        const done = sweep();
        if (done instanceof Promise) {
          running = true;
          done.catch((err: unknown) => said(failure, err)).finally(() => { running = false; });
        }
      } catch (err) {
        said(failure, err);
      }
    }, ms);
  }
}

/** The sweep of the CI ledger and, after it, that of the history, which keeps what the ledger has not counted (HEY-274); none for a `board` that has no such sweep. PURE. */
const ledgerSweeps = (board: Readonly<{ ciLedger?: () => void; history?: () => void }>): { sweep: () => void; failure: string }[] => [
  ...(board.ciLedger === undefined ? [] : [{ sweep: board.ciLedger, failure: "the CI ledger could not be written" }]),
  ...(board.history === undefined ? [] : [{ sweep: board.history, failure: "the history that nothing reads any more could not be cut" }]),
];

/** The sweep that continues, then replaces, a reviewer herdr calls working that retries a provider error or says nothing (HEY-260), for a `pool` that has it. */
function stalledReviewerSweeps(pool: Readonly<{ recoverStalledReviewers?: () => void | Promise<void> }>): { sweep: () => unknown; failure: string; ms: number }[] {
  return pool.recoverStalledReviewers === undefined ? [] : [{ sweep: () => pool.recoverStalledReviewers?.(), failure: "the stalled reviewers could not be recovered", ms: REVIEW_START_MS }];
}

/**
 * THE `gh` WRAPPER AT START-UP (A11-84): the installed wrapper is checked before the pool is made, because every worker's `gh` and the reviewer's token mint depend on
 * it. The check logs a divergence LOUDLY and re-renders the wrapper through the one guarded writer, and a refused re-render is logged and the instance starts anyway.
 * A child that cannot be run at all is logged here, so the instance never runs silent.
 *
 * @param given the check's optional writer of its report, and its optional runner of the start-up program
 * @param given.err where each line of the report is written
 * @param given.run runs the start-up program and answers how it ended
 */
export async function checkGhWrapperAtStart({ err = (line: string) => process.stderr.write(line), run = runStartupProgram }:
    { err?: (line: string) => void; run?: (program: string) => Promise<{ status: number | null; error?: Error }> | { status: number | null; error?: Error } } = {}): Promise<void> {
  const child = await run(STARTUP_PROGRAM);
  if (child.error === undefined && child.status === 0) return;
  const why = child.error?.message ?? `the check exited ${child.status}`;
  err(`ERROR gh wrapper: cannot be checked (${why.split("\n")[0]}), so the instance does not know its App identity is in place\n`);
}

/**
 * The request handler, with every dependency named, so a test drives it without a socket.
 * A new-ticket run queues its tickets through the board's own checks, which exist once this function returns, and the pool calls them only as a run ends.
 * Every queue add goes through `queueTickets`, the one place it is made.
 * The returned `known`, `terminalAddress` and `update` are what the board thread's snapshot reads, and `queueWritten` is returned so a test drives it as the pool does.
 * `readiness` is returned so a test can wait for its background scoring.
 *
 * @param deps the dependencies the board is made from, each of which a test may replace
 */
export function createBoard(deps: BoardDeps) {
  const { settings, source, codeHost, key } = deps;
  const now = deps.now ?? Date.now;
  const files = openQueueFiles({ path: deps.queuePath, max: settings.max, log });
  const store = createQueueStore(files.queue, { save: files.save, changed: deps.queueChanged, err: log });
  const queueWritten = (keys: readonly string[], after: QueueAfter, stillWanted: () => boolean): Promise<QueuedWritten> => queueWrittenOf(board, keys, after, stillWanted);
  const pool = deps.pool ?? createPool(store, { queueWritten, ...deps.poolDeps, settings, source, codeHost, hook: { node: process.execPath, bin: BIN } });
  const known = { tickets: new Map<string, Ticket>(), claims: new Map<string, string>() };
  let claimantName: string | undefined;
  const claimant = (): string => (claimantName ??= claimantOf(settings));
  let warnedNoName = false;

  async function terminalAddress(): Promise<string | null> {
    const ports = deps.exposure?.ports() ?? null;
    if (deps.exposure === undefined || ports === null) return settings.terminal;
    const name = await deps.exposure.machineName();
    if (name === null && !warnedNoName) {
      warnedNoName = true;
      process.stderr.write("ticket:serve: the exposure cannot name this machine (is it running?), so the board is handed the stored terminal address\n");
    }
    return effectiveTerminal(settings.terminal, name === null ? null : deps.exposure.terminal({ name, port: ports.terminal }));
  }

  const wake = () => { boardWrites.background(() => { unwatched(() => { void pool.tick(); }); }); };
  function queueTickets(tickets: readonly Ticket[], choice: RunChoice, { plan, again = false, keepExisting = false, origin }: { plan: boolean; again?: boolean; keepExisting?: boolean; origin?: QueuedOrigin }): readonly QueuedChoice[] {
    const first = plan ? planFirst(tickets) : null;
    const queue = store.get();
    const queued = again ? queueOnChoice(queue, { tickets, choice, now: now(), planFirst: first, keepExisting }) : { queue: enqueue(queue, tickets, choice, now(), first), choices: [] };
    const added = tickets.filter((ticket) => find(queue, ticket.key) === undefined).map(({ key }) => key);
    store.set(origin === undefined ? queued.queue : markQueuedBy(queued.queue, added, { ...origin, findings: findingKeys(settings.stateDir, queued.queue.entries) }));
    wake();
    return queued.choices;
  }
  const plans = plansOf(settings, source);

  function planFirst(tickets: readonly Ticket[]): PlanFirst | null {
    if (!plans || settings.plan === null) return null;
    const pattern = new RegExp(settings.plan);
    const { planModel, planEffort } = readChoice(deps.choicePath);
    return { keys: new Set(tickets.filter((ticket) => !hasPlan(ticket, pattern)).map((ticket) => ticket.key)), choice: { model: planModel, effort: planEffort },
      batch: plansInBatches(settings.planner) };
  }

  const plugins = pluginsApi({ hostPath: deps.hostPath ?? hostFilePath(), settings, seam: deps.plugins, warm: deps.warmPlugins });
  const update = updateReader(deps, store);
  const paths = { hostPath: deps.hostPath, queuePath: deps.queuePath, choicePath: deps.choicePath, pluginRecord: deps.poolDeps?.pluginRecord };
  const readiness = instanceReadiness(settings.stateDir, deps.askReadiness);
  const board: Board = { deps, settings, source, store, pool, now, known, claimant, plans, paths, update, wake, queueTickets, terminalAddress, plugins, readiness, health: deps.health, ...trackerReads(source, settings) };

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    return answerKeyed(request, response, { port: settings.port, key, api });
  }

  const writes = keeperOf({ queuePath: deps.queuePath, limits: deps.writeLimits, now, run: (path, body) => routed({ method: "POST", path, body, query: new URLSearchParams() }) });

  async function api(method: string, path: string, body: Json, query = new URLSearchParams()): Promise<[number, unknown]> {
    const within = Number(query.get("answerWithin"));
    const inTime = method === "POST" && within > 0 ? writes.answer(path, body, within) : undefined;
    return inTime ?? routed({ method, path, body, query });
  }

  function routed({ method, path, body, query }: Readonly<{ method: string; path: string; body: Json; query: URLSearchParams }>): Promise<[number, unknown]> {
    return boardWrites.during({ method, path }, () => {
      const answer = routeApi(board, method, path, body, query);
      return method === "GET" ? answer : onceSaved(store, answer);
    });
  }

  return { handle, api, resumeWrites: writes.resume, pool, store, queueTickets, queueWritten, wake, plugins, known, terminalAddress, update, readiness };
}

/** The keeper of the writes this board accepted, those a POST with `answerWithin` asks for (HEY-272), saved beside the queue file at `queuePath`, told the time by `now`, with `limits` in place of its own, running each route by `run`. */
function keeperOf({ queuePath, limits, now, run }: Readonly<{ queuePath: string; limits: BoardDeps["writeLimits"]; now: () => number; run: (path: string, body: Json) => Promise<[number, unknown]> }>): Keeper {
  return createKeeper({ ...limits, path: join(dirname(queuePath), "accepted-writes.json"), now, run: (path, body) => run(path, body as Json) });
}

/**
 * A new-ticket run's tickets queued as the run ends (A11-420): checked as `POST /api/queue` checks them, and added by `queueTickets` on the choice the request was stamped with. A
 * refusal, `refuseTaken`'s or the one `enqueue` throws (`refuseParents` and the rest), is answered as its sentence. A ticket that cannot be read throws. `stillWanted` is asked once the
 * tracker has been read, just before the add, which nothing can come between: a request stopped while its tickets were being read queues none.
 *
 * @param board the board the tickets are queued on
 * @param keys the keys of the tickets to queue
 * @param after the choice the tickets are queued on, and whether they are planned first
 * @param after.model the model the tickets are queued on
 * @param after.effort the effort the tickets are queued on
 * @param after.plan whether the tickets are planned first
 * @param stillWanted answers whether the request still wants its tickets queued
 */
async function queueWrittenOf(board: Board, keys: readonly string[], { model, effort, plan }: QueueAfter, stillWanted: () => boolean): Promise<QueuedWritten> {
  const taken = await checkedForQueue(board, keys);
  if (taken.refusal !== null) return { refused: taken.refusal.error };
  if (!stillWanted()) return { refused: STOPPED_BEFORE_QUEUEING };
  try {
    board.queueTickets(taken.tickets, { model, effort }, { plan });
  } catch (err) {
    return { refused: String((err as Error)?.message ?? err) };
  }
  return { queued: taken.tickets.length };
}

/**
 * The tickets `keys` name, read as a queue route reads them, and the refusal {@link refuseTaken} gives, if any: what `POST /api/queue` and a writer run's queueing (A11-420) check alike.
 *
 * A PARENT IS QUEUED AS ITS OPEN SUB-ISSUES, never itself (A11-76, `refuseParents`). A page whose list was read before a parent's sub-issues existed still offers the parent's
 * checkbox, so Select all sends it, and a writer run that files an epic hands its parent over with its children: refusing the whole batch for that one key queued nothing (A11-429).
 * Each parent is replaced by its open sub-issues in the order `POST /api/queue-children` gives them, a sub-issue that is itself a parent by its own, and a ticket named twice, by whatever keys the tracker knows it, is queued once.
 *
 * @param board the board whose tracker, store and known tickets are read
 * @param keys the keys the request names
 */
async function checkedForQueue(board: Pick<Board, "settings" | "source" | "store" | "known" | "claimant">, keys: readonly string[]): Promise<TakenCheck> {
  const tickets: Ticket[] = [];
  const seen = new Set<string>();
  const add = async (key: string, of?: string): Promise<void> => {
    if (seen.has(key)) return;
    seen.add(key);
    const ticket = await queuedTicket(board, key, of);
    const children = ticket.children ?? [];
    if (children.length === 0) {
      if (!tickets.some((taken) => taken.key === ticket.key)) tickets.push(ticket);
      return;
    }
    const order = childOrder(children, board.source.blockers ? await board.source.blockers(children) : null);
    for (const child of order.keys) await add(child, key);
  };
  for (const key of keys) await add(key);
  return refuseTaken(board, tickets);
}

/**
 * The first of `tickets` another instance holds, as the answer a queue route refuses with (A11-144, A11-168). A ticket in work with no run here is read again, with
 * its claim, and decided on what the tracker says now: one moved to Todo since the list was read, or claimed by this instance, is queued, with the copy just read. A tracker
 * that cannot be asked is a 503, never "taken": the board does not say another instance holds a ticket it could not read.
 * A list whose claims could not be read marks nothing, so every ticket in work with no run here is read again.
 *
 * @param board the board whose settings, tracker, store and known tickets are read
 * @param tickets the tickets to check, as the list read them
 */
async function refuseTaken(board: Pick<Board, "settings" | "source" | "store" | "known" | "claimant">, tickets: readonly Ticket[]): Promise<TakenCheck> {
  const checked: Ticket[] = [];
  for (const listed of tickets) {
    if (holdsRun(board, listed.key) || !inWork(listed, board.settings.takenStates)) {
      checked.push(listed);
      continue;
    }
    const read = await readHolder(board.source, listed.key);
    if ("status" in read) return { refusal: read, tickets };
    rememberHolder(board, read.ticket, read.claimant);
    const state = takenState(read.ticket, board.settings.takenStates, read.claimant, board.claimant());
    if (state !== null && read.claimant !== undefined) return { refusal: { status: 409, error: takenRefusal(read.ticket.key, state, read.claimant) }, tickets };
    checked.push(read.ticket);
  }
  return { refusal: null, tickets: checked };
}

/**
 * The ticket and its latest claim as the tracker says them now, or the 503 a queue route answers with when it cannot be asked. A ticket the tracker has none of throws as
 * `queuedTicket` does, so a route's own error handling words it.
 *
 * @param source the tracker the ticket is read from
 * @param key the ticket's key
 */
async function readHolder(source: TicketSource, key: string): Promise<Readonly<{ ticket: Ticket; claimant: string | undefined }> | Refusal> {
  let ticket: Ticket | null;
  try {
    ticket = await source.read(key);
  } catch (err) {
    return unreadable(key, err);
  }
  if (ticket === null) throw new Error(`no ticket ${key}`);
  try {
    return { ticket, claimant: source.claims === undefined ? undefined : (await source.claims([key])).get(key) };
  } catch (err) {
    return unreadable(key, err);
  }
}

/**
 * Keep what the tracker just said of `ticket` and its latest claim, so the list and the queue routes after it decide on the same copy.
 *
 * @param board the board whose known tickets are kept
 * @param board.known the tickets and claims the board has been told of
 * @param ticket the ticket the tracker just said
 * @param claimant the ticket's latest claimant, or none
 */
function rememberHolder({ known }: Pick<Board, "known">, ticket: Ticket, claimant: string | undefined): void {
  known.tickets.set(ticket.key, ticket);
  if (claimant === undefined) known.claims.delete(ticket.key);
  else known.claims.set(ticket.key, claimant);
}

/**
 * The ticket a queue route adds: the page's copy, else the tracker's. A ticket with an open decision is queued like any other, and its planner settles it (A11-257).
 * Throws when the tracker has no such ticket: `of` names the parent it is a sub-issue of, when it is one.
 *
 * @param board the board whose known tickets and tracker are read
 * @param board.known the tickets the board has been told of
 * @param board.source the tracker, which reads a ticket the board does not know
 * @param key the key of the ticket to add
 * @param of the key of the parent the ticket is a sub-issue of, when it is one
 */
async function queuedTicket({ known, source }: Pick<Board, "known" | "source">, key: string, of?: string): Promise<Ticket> {
  const copy = known.tickets.get(key);
  if (copy !== undefined) return copy;
  const fresh = await source.read(key);
  if (fresh === null) throw new Error(of === undefined ? `no ticket ${key}` : `no ticket ${key}, a sub-issue of ${of}`);
  return fresh;
}

/**
 * The route table: each request is answered by the first group that names its method and path, and a path none names is a 404.
 *
 * @param board the board the routes act on
 * @param method the request's method
 * @param path the request's path
 * @param body the request's parsed body
 * @param query the request's query string
 */
async function routeApi(board: Board, method: string, path: string, body: Json, query: URLSearchParams): Promise<[number, unknown]> {
  return (await readRoute(board, method, path, query))
    ?? (await postRoute(board, method, path, body))
    ?? (await writerRoute(board, method, path, body))
    ?? (await settingsEditRoute(board, method, path, body))
    ?? (await pluginActionRoute(board, method, path, body))
    ?? (await queueActionRoute(board, method, path, body))
    ?? (await heldRepoRoutes(board, { method, path, body }))
    ?? (await mcpRoutes(mcpDepsOf(board), method, path, body, query))
    ?? budgetRoute(board.deps.budget, method, path)
    ?? readinessAnswer(board, method, path, body)
    ?? storeRoute(board, { method, path, body, query })
    ?? [404, { error: `no route ${method} ${path}` }];
}

/**
 * The routes over the files the board keeps beside its queue: its After-merge checks, lessons, session asks and signals.
 *
 * @param board what holds the settings, the queue and the clock
 * @param request the request's method, path, body and query
 */
function storeRoute(board: Board, request: Readonly<{ method: string; path: string; body: Json; query: URLSearchParams }>): [number, unknown] | undefined {
  const { settings, store, now } = board;
  const { method, path, body, query } = request;
  const { stateDir } = settings;
  const asks = { stateDir, now, queue: store.get };
  return afterMergeRoute({ stateDir, now }, method, path, body)
    ?? lessonsRoute({ stateDir, on: settings.lessons === true }, method, path, body)
    ?? sessionAsksRoute(asks, method, path, query)
    ?? sessionAnswerRoute(asks, method, path, body)
    ?? boardSignalsRoute({ stateDir, now }, method, path)
    ?? filingsRoute({ stateDir, now, onBoard: () => keysOnBoard(store.get()) }, { method, path, body, query });
}

/**
 * The routes of a held repository: a person's release of its hold (HEY-109), and the move of a ticket to the board that owns its repository (HEY-138, HEY-318).
 *
 * @param board what holds the queue, the clones and the pool
 * @param request the request's method, path and body
 */
async function heldRepoRoutes(board: Board, request: MoveRequest): Promise<[number, unknown] | undefined> {
  const released = await repoHoldRoute({ store: board.store, clones: board.settings.clones, origins: () => warmOrigins(board.settings.clones, board.now), wake: board.wake, view: () => queueView(board) }, request.method, request.path);
  return released ?? moveRoute(moveDepsOf(board), request);
}

/**
 * What the MCP routes act on (A11-476, A11-477): the tracker, the clock, the code host, and the repositories a bare `repo#n` is resolved against, the dependency sweep's when a test names them, else the reviewer gate's;
 * the pool's read of a run's terminal (A11-479) and its review by hand (HEY-5), when the pool has them; the address of the board's page (A11-480), from the exposure, as the terminal's is; and the host file a setting is read and set in (A11-504).
 *
 * @param board the board the MCP routes act on
 */
function mcpDepsOf(board: Board): McpRouteDeps {
  const { deps } = board;
  const { readPane, review } = board.pool;
  return { source: board.source, now: board.now, codeHost: deps.codeHost, repositories: async () => deps.repositories?.() ?? gateRepositories(deps.settings.clones),
    pageAddress: () => pageAddressOf(deps.exposure, deps.settings.uiPort), monitoringLogs: deps.settings.monitoring?.logs ?? null, ...(readPane === undefined ? {} : { pane: readPane }), ...(review === undefined ? {} : { review }), ...hostReaderOf(deps), settings: settingKeysOf(board), ...limitNotesOf(board),
    say: (line) => void process.stderr.write(`ticket:serve: ${line}\n`),
    movedRepo: (repo) => movedRepoNamed(board.store.get(), repo), fileElsewhere: (movedTo, filing) => fileOnOwningBoard(owningDepsOf(board), movedTo, filing),
    unlinked: (blocker, waiter) => releaseUnlinked(board, blocker, waiter),
    commented: (key) => forgetMissing(boardGuard(board.settings.stateDir, board.now), key) };
}

/** A person removed the relation `blocker` blocks `waiter` on `board` (HEY-248): the waiter's queued run, if the board stopped it for a wait on `blocker`, no longer waits on it, and the pool is woken to start it. */
function releaseUnlinked(board: Board, blocker: string, waiter: string): void {
  const { store, now, wake } = board;
  const before = store.get();
  const after = releaseWait(before, { key: waiter, blockers: [blocker], by: "unlink", now: now() });
  if (after === before) return;
  store.set(after);
  process.stderr.write(`ticket:serve: ${waiter} no longer waits on ${blocker}: a person removed the relation\n`);
  wake();
}

/** The host's health as this board reads it, with its `pressure` when the board has a jobserver (HEY-143). */
function hostReaderOf({ pressure }: BoardDeps): Pick<McpRouteDeps, "host"> {
  return pressure === undefined ? {} : { host: () => readHost(defaultHostDeps(pressure)) };
}

/**
 * How this board finds and reaches the board that owns a moved repository (HEY-138).
 *
 * @param board its settings name this instance's port and key file
 */
function owningDepsOf(board: Pick<Board, "settings">): OwningBoardDeps {
  return owningBoardDeps({ port: board.settings.port, keyPath: boardKeyPath(board.settings.stateDir) });
}

/**
 * What the move of a ticket to the board that owns its repository acts on (HEY-138, HEY-318): the queue, the tracker, the pool's Remove, Dismiss and hold on starts, the owning board and the record of moves.
 *
 * @param board what holds them
 */
function moveDepsOf(board: Board): MoveRouteDeps {
  const { store, source, now, pool, wake } = board;
  return { store, source, now, remove: (key) => pool.remove(key), dismiss: (key) => pool.dismiss(key), holdStart: (key) => pool.holdStart?.(key) ?? (() => {}), wake, stateDir: board.settings.stateDir, owning: owningDepsOf(board) };
}

/** What the write route tells of the tracker's plan limit (A11-535), into `stateDir`'s record at `now`: a refused new ticket is reported in `needs_attention` at once, and a filed one ends the report. */
function limitNotesOf({ settings: { stateDir }, now }: Pick<Board, "settings" | "now">): Pick<McpRouteDeps, "noteRefused" | "noteFiled" | "recentlyArchived"> {
  return { noteRefused: (message) => noteRefused(stateDir, message, now()), noteFiled: () => noteFiled(stateDir), recentlyArchived: () => recentlyArchivedIn(stateDir) };
}

/**
 * The repositories the board works in, as the reviewer gate names them (the clones' origins read first), or none when the gate does not load: a bare `repo#n` then names no repository, and the refusal says so.
 *
 * @param clones the board's clones, whose origins are read
 */
async function gateRepositories(clones: TicketSettings["clones"]): Promise<readonly string[]> {
  try {
    return reviewedRepositoriesOf(clones, await warmOrigins(clones));
  } catch (err) {
    void err;
    return [];
  }
}

/**
 * What `atomaut mcp`'s `config` reads and sets a host setting through (A11-504): the host file and the queue file this board reads, and the Settings page's own view of them, read by the page's own `GET /api/settings`.
 *
 * @param board the board whose files are read
 */
function settingKeysOf(board: Board): NonNullable<McpRouteDeps["settings"]> {
  const { paths } = board;
  return { hostPath: paths.hostPath ?? hostFilePath(), ...(paths.queuePath === undefined ? {} : { queuePath: paths.queuePath }), exists: existsSync,
    view: async () => ((await readRoute(board, "GET", "/api/settings", new URLSearchParams())) as [number, View])[1] };
}

/**
 * The routes that act on one queued run: amend, remove, retry, approve, respond, answer, start anyway, stop, close, dismiss, type into its pane, and apply or discard its edit; and a decision for its ticket, which needs no run.
 *
 * @param board the board the run is on
 * @param method the request's method
 * @param path the request's path
 * @param body the request's parsed body
 */
async function queueActionRoute(board: Board, method: string, path: string, body: Json): Promise<[number, unknown] | undefined> {
  const { wake } = board;
  const action = /^\/api\/queue\/([A-Za-z0-9_-]+)\/(amend|remove|retry|approve|respond|talk|start-anyway|stop|close|dismiss|apply-edit|discard-edit|answer|decision|input)$/.exec(path);
  if (method === "POST" && action) {
    const [, key, verb] = action;
    const done = await queueActionOf({ board, verb, key, body });
    if (done !== undefined) return done;
    wake();
    return [200, queueView(board)];
  }
  return undefined;
}

/**
 * What one queued run's action does before the board's answer: the verbs that answer at once, the remove's refusal, and the retry's. Undefined when the run's own change is the one
 * left to make, and the route answers the queue's view. A person's decision appended to the ticket's Decisions with no run waiting on one (A11-467): the tracker is written, and the queue is not.
 * The pool's, like Dismiss: a queued run's ticket is put back before the run leaves the queue, and a run that is not queued is a 409 that says why, not a 200 over an unchanged run (HEY-107).
 * The pool's, like Respond: a parked run's workspace is closed first, a `wrong-repo` naming the organisation's repository is queued there, and a run that cannot be retried is a 409 that says why, not a 200 (A11-355).
 *
 * @param parts what the action acts on
 * @param parts.board the board the run is on
 * @param parts.verb the run's action, from the path
 * @param parts.key the run's key
 * @param parts.body the request's body
 */
async function queueActionOf({ board, verb, key, body }: Readonly<{ board: Board; verb: string; key: string; body: Json }>): Promise<[number, unknown] | undefined> {
  const { store, pool } = board;
  if (verb === "answer") return answerRoute(board, key, body);
  if (verb === "input") return paneInputRoute(pool.typeIntoPane, key, body);
  if (writesDecisions(verb, body)) return decisionWritingRoute({ ...board, start: () => overrideOverlap({ board, key }), view: () => queueView(board) }, { verb, key, body });
  if (verb === "amend") store.set(amend(store.get(), key, validChange(body, ["model", "effort"])));
  const notRemoved = verb === "remove" ? await refusalOf(() => pool.remove(key)) : undefined;
  if (notRemoved !== undefined) return notRemoved;
  if (verb === "retry") { if (pool.retry === undefined) throw new Error("this board takes no retry"); try { await pool.retry(key); } catch (error) { return [409, { error: String((error as Error)?.message ?? error) }]; } }
  await queueMutationOf({ board, verb, key });
  return undefined;
}

/** Run `act`: the 409 that says why when it refuses, or undefined when it did what was asked. */
async function refusalOf(act: () => Promise<void>): Promise<[number, unknown] | undefined> {
  try {
    await act();
    return undefined;
  } catch (error) {
    return [409, { error: String((error as Error)?.message ?? error) }];
  }
}

/**
 * The queued run's change that leaves the answer to the queue's view: approve, respond, talk, start anyway, stop, close, dismiss, and the edit's apply or discard. The pool's, like Close:
 * a parked run's workspace is closed before its round is queued, and a refusal is named (A11-154). A talk session needs a saved session to resume, and says so when there is none. A person's
 * override of the overlap wait is recorded on the run and logged (A11-125). The pool's, like Close: a parked run's workspace is closed before the run leaves the board. Apply re-reads the
 * ticket before it writes, and Discard drops the proposal the queue holds (A11-91). Only a person's request does either.
 *
 * @param parts what the change acts on
 * @param parts.board the board the run is on
 * @param parts.verb the run's action, from the path
 * @param parts.key the run's key
 */
async function queueMutationOf({ board, verb, key }: Readonly<{ board: Board; verb: string; key: string }>): Promise<void> {
  const { store, pool, now } = board;
  if (verb === "approve") store.set(approve(store.get(), key, now()));
  if (verb === "respond") await pool.respond(key);
  if (verb === "talk") pool.talk?.(key);
  if (verb === "start-anyway") await overrideOverlap({ board, key });
  if (verb === "stop") pool.stop(key);
  if (verb === "close") await pool.close(key);
  if (verb === "dismiss") await pool.dismiss(key);
  if (verb === "apply-edit") await pool.applyEdit(key);
  if (verb === "discard-edit") pool.discardEdit(key);
}

/**
 * A person's override of the overlap wait, which the board records on the run and logs (A11-125).
 *
 * @param parts what the override acts on
 * @param parts.board the board the run is on
 * @param parts.key the run's key
 */
async function overrideOverlap({ board, key }: Readonly<{ board: Board; key: string }>): Promise<void> {
  const { store, now } = board;
  store.set(startAnyway(store.get(), key, now()));
  process.stderr.write(`ticket:serve: ${key} starts anyway: a person overrode its overlap with ${store.get().entries.find((e) => e.ticket.key === key)?.overlapOverride?.holder ?? "a run"}\n`);
}

/**
 * A person's answer to the run waiting on them (A11-250): `{ answer, who? }`. The pool writes it into the ticket's Decisions and then sends it to the run. The answer is the queue and what the pool did: `written`, `delivered`
 * and, when the run was not told, `why`. A refusal is a 400 with its reason; an answer in the ticket that herdr would not take to the run is a 502, which says so.
 *
 * @param board the board the run is on
 * @param key the run's key
 * @param body the request's body, with the `answer` and an optional `who`
 */
async function answerRoute(board: Board, key: string, body: Json): Promise<[number, unknown]> {
  const { pool, wake } = board;
  if (pool.answer === undefined) throw new Error("this board takes no answers");
  if (typeof body.answer !== "string") throw new Error("answer must be the text of the person's answer");
  if (body.who !== undefined && typeof body.who !== "string") throw new Error("who must be the name the answer is recorded under");
  try {
    const answered = await pool.answer(key, { answer: body.answer, ...(body.who === undefined ? {} : { who: body.who }) });
    wake();
    return [200, { ...queueView(board), ...answered }];
  } catch (error) {
    if (!(error instanceof AnswerNotDelivered)) throw error;
    wake();
    return [502, { error: error.message, written: true, delivered: false }];
  }
}

/**
 * A change to a run's model or effort, or to the settings', names only what it changes, and each part is held to the rules queueing uses.
 *
 * @param body the request's body, which names the parts it changes
 * @param parts the parts this change may name: a queued run has no planning choice of its own to change
 */
function validChange<P extends keyof SavedChoice>(body: Json, parts: readonly P[]): Partial<Pick<SavedChoice, P>> {
  const named = parts.filter((part) => body[part] !== undefined).map((part) => [part, String(body[part])] as const);
  for (const [part, value] of named) CHOICE_PARTS[part](value);
  return Object.fromEntries(named) as Partial<Pick<SavedChoice, P>>;
}

/**
 * The Plugins section's actions (A11-163): install, enable, disable and uninstall a plugin, written as `atomaut plugin` writes them, through the one writer. A refusal is the CLI's sentence and
 * nothing is written. The change takes effect when the board restarts, which the answer says. `/api/plugins/secret` stores a secret typed on the page (A11-445): its answer and its refusals never
 * carry the value, and nothing on this route logs the body.
 *
 * @param board the board whose plugins act
 * @param method the request's method
 * @param path the request's path
 * @param body the request's parsed body
 */
async function pluginActionRoute(board: Board, method: string, path: string, body: Json): Promise<[number, unknown] | undefined> {
  const notAPluginAction = method !== "POST" || (path !== "/api/plugins/action" && path !== "/api/plugins/secret");
  if (notAPluginAction) return undefined;
  try {
    return [200, path === "/api/plugins/secret" ? await board.plugins.secret(body) : await board.plugins.act(body)];
  } catch (error) {
    if (!(error instanceof PluginCommandRefusal) && !(error instanceof SecretRefusal)) throw error;
    return [400, { error: error.message }];
  }
}

/**
 * The Settings page's edits: a preview, a save and a restore of one file, each checked by the readers (`settings-edit.ts`). They sit beside the other
 * writes, so they are behind the instance's key and its same-origin refusal, and a file is named here by its kind, never by a path a request gives.
 *
 * @param board the board whose files are edited
 * @param method the request's method
 * @param path the request's path
 * @param body the request's parsed body
 */
async function settingsEditRoute(board: Board, method: string, path: string, body: Json): Promise<[number, unknown] | undefined> {
  const edit = /^\/api\/settings\/(preview|save|restore)$/.exec(path);
  if (method !== "POST" || !edit) return undefined;
  const options = { hostPath: board.deps.hostPath ?? hostFilePath(), queuePath: board.deps.queuePath };
  const file = editFileOf(body.file);
  if (edit[1] === "restore") return [200, await restoreBackup(options, file)];
  const changes = changesOf(body.changes);
  if (edit[1] === "preview") return [200, await previewEdit(options, file, changes)];
  const confirmed = Array.isArray(body.confirmed) ? body.confirmed.map(String) : [];
  return [200, await saveEdit(options, file, changes, { base: String(body.base ?? ""), confirmed })];
}

/**
 * The file a Settings edit names: the host file or the primary project's declaration, and no other.
 *
 * @param value the `file` the request names
 */
function editFileOf(value: unknown): EditFile {
  if (value === "host.json" || value === "project.json") return value;
  throw new Error("file must be host.json or project.json");
}

/**
 * The changes a Settings edit names: each a key with its value, or with `remove: true`.
 *
 * @param value the `changes` the request gives
 */
function changesOf(value: unknown): Change[] {
  if (!Array.isArray(value)) throw new Error("changes must be a list of { key, value } or { key, remove: true }");
  return value.map((change): Change => {
    if (!isObject(change) || typeof change.key !== "string") throw new Error("each change names a key");
    if (change.remove === true) return { key: change.key, remove: true };
    if (change.value === undefined) throw new Error(`${change.key} names no value, and is not removed`);
    return { key: change.key, value: change.value };
  });
}

/**
 * The new-ticket request routes: a request is queued, and a run is stopped or dismissed. The board makes the tickets when a run's drafts are read.
 *
 * @param board the board the request is for
 * @param method the request's method
 * @param path the request's path
 * @param body the request's parsed body
 */
async function writerRoute(board: Board, method: string, path: string, body: Json): Promise<[number, unknown] | undefined> {
  if (method === "POST" && path === "/api/writer") return newTicketRequest(board, body);
  if (method === "POST" && path === "/api/grill-ticket") return grillTicketRoute(board, body);
  if (method === "POST" && path === "/api/writer/dismiss-finished") return dismissFinishedRoute(board, body);
  const writer = /^\/api\/writer\/([A-Za-z0-9_-]+)\/(stop|dismiss|retry)$/.exec(path);
  if (method === "POST" && writer) return writer[2] === "retry" ? writerRetryRoute(board, writer[1], body) : writerRunAction(board, writer[1], writer[2]);
  return undefined;
}

/**
 * A new-ticket request: a run of the ticket writer, which leaves drafts, and the board makes a ticket from each one when the run ends. An agent's request goes to the agent filing hold,
 * and the mode, the form and the placement are checked here; the run itself is queued by `queuedWriterRequest`, on the choice the request was stamped with.
 *
 * @param board the board the request is queued on
 * @param body the request as the route was sent it
 */
async function newTicketRequest(board: Board, body: Json): Promise<[number, unknown]> {
  const { settings } = board;
  if (settings.writer === null) throw new Error("this machine names no tickets.writer, so it writes no tickets: name one in the host file");
  const request = typeof body.request === "string" ? body.request.trim() : "";
  if (request === "" || request.length > WRITER_REQUEST_CHARS) throw new Error(`a request is 1 to ${WRITER_REQUEST_CHARS} characters`);
  if (body.agent !== undefined) return agentWriterRequest(board, body, request);
  const mode = requestMode(body, settings);
  const form = writerForm(body, settings);
  const placement = writerPlacement(body, form);
  return queuedWriterRequest({ board, body, request, mode, form, placement });
}

/**
 * The mode a new-ticket request names: "quick" when it names none, and a grill only on a machine that names a terminal, where the run's terminal opens.
 *
 * @param body the request as the route was sent it
 * @param settings the machine's ticket settings
 */
function requestMode(body: Json, settings: TicketSettings): "quick" | "grill" {
  const mode = body.mode === undefined ? "quick" : body.mode;
  if (mode !== "quick" && mode !== "grill") throw new Error("mode must be \"quick\" or \"grill\"");
  if (mode === "grill" && settings.terminal === null) throw new Error("grill needs tickets.terminal, where the run's terminal opens: name it in the host file, or choose quick");
  return mode;
}

/**
 * The new-ticket request queued as a run of the ticket writer. The model and effort are read now and stamped on the request, so a change in Settings reaches the next request, and this
 * one keeps its own, and the parent, when the form names one, is read afresh, so a ticket the tracker has none of is refused before the run is queued.
 *
 * @param parts what the request is queued with
 * @param parts.board the board the request is queued on
 * @param parts.body the request as the route was sent it
 * @param parts.request the request's text, trimmed
 * @param parts.mode the request's mode
 * @param parts.form the choices the form made
 * @param parts.placement who places the ticket
 */
async function queuedWriterRequest({ board, body, request, mode, form, placement }: Readonly<{ board: Board; body: Json; request: string; mode: "quick" | "grill"; form: Readonly<Record<string, string | undefined>>; placement: Placement }>): Promise<[number, unknown]> {
  const { deps, settings, source, store, now, wake } = board;
  const saved = readChoice(deps.choicePath);
  const queueAfter = queueAfterOf(body, saved);
  if (form.parent !== undefined && (await source.read(form.parent)) === null) throw new Error(`no ticket ${form.parent}`);
  const { model, effort } = writerChoice({ settings, saved });
  const id = `w${now().toString(36)}`;
  store.set(queueWriter(store.get(), { id, request, mode, placement, form, model, effort, ...(queueAfter === undefined ? {} : { queueAfter }) }, now()));
  wake();
  return [200, { ...writersViewOf(store.get()), id }];
}

/**
 * A Grill on a ticket that holds an open decision, or a screen's behaviour to grill (A11-134), is a person's own choice (A11-257): the New ticket Grill in a terminal, with the ticket on the run.
 * The run files nothing; its answers are written into the ticket when it ends decided (`pool-board-runs.ts`). The ticket is read afresh and checked before the run is queued.
 *
 * @param board the board the request is queued on
 * @param body the request as the route was sent it
 */
async function grillTicketRoute(board: Board, body: Json): Promise<[number, unknown]> {
  const { deps, settings, store, now, wake } = board;
  const key = String(body.key ?? "");
  const ticket = await grillTarget(board, key);
  const saved = readChoice(deps.choicePath);
  const { model, effort } = writerChoice({ settings, saved });
  store.set(queueWriter(store.get(), { id: `w${now().toString(36)}`, request: `Grill ${key}`, mode: "grill", placement: "auto", form: {}, model, effort, ticket: key,
    startedFrom: ticket.description }, now()));
  wake();
  return [200, writersViewOf(store.get())];
}

/**
 * The ticket a Grill names, as the tracker reads it now: a machine that names a writer and a terminal, a key that is a ticket's key, a ticket the tracker has, and one that holds
 * an open decision or a screen behaviour to grill. Throws naming the fault.
 *
 * @param board the board the tracker is read through
 * @param key the ticket the Grill names
 */
async function grillTarget(board: Board, key: string): Promise<Ticket> {
  const { settings, source } = board;
  if (settings.writer === null) throw new Error("this machine names no tickets.writer, so it writes no tickets: name one in the host file");
  if (settings.terminal === null) throw new Error("Grill needs a terminal: name tickets.terminal in the host file");
  if (!TICKET_KEY.test(key)) throw new Error(`key must be a ticket's key, such as A11-12, not ${key}`);
  const ticket = await source.read(key);
  if (ticket === null) throw new Error(`no ticket ${key}`);
  if (sectionsNeeded(ticket).length === 0) throw new Error(`${key} has no open decision and no screen behaviour to grill`);
  return ticket;
}

/**
 * The notification centre's Clear all: the finished requests the page lists (`ids`; all of them when it names none) go in one write, and a request still under way is left as it is.
 * Ids that are present but not a list of strings are refused, never read as "none named", which would clear work the caller did not name.
 *
 * @param board the board the requests are dismissed on
 * @param body the request as the route was sent it
 */
async function dismissFinishedRoute(board: Board, body: Json): Promise<[number, unknown]> {
  const { store, wake } = board;
  if (body.ids !== undefined && !(Array.isArray(body.ids) && body.ids.every((id) => typeof id === "string"))) throw new Error("ids must be a list of new-ticket request ids");
  store.set(dismissFinishedWriters(store.get(), body.ids as string[] | undefined));
  wake();
  return [200, writersViewOf(store.get())];
}

/**
 * A new-ticket request's stop or dismiss: the request must be this board's own, and the run is stopped or its record dismissed.
 *
 * @param board the board the request is on
 * @param run the request's id
 * @param verb the action, from the path
 */
async function writerRunAction(board: Board, run: string, verb: string): Promise<[number, unknown]> {
  const { store, pool, wake } = board;
  if (writerOf(store.get(), run) === undefined) throw new Error(`no new-ticket request ${run}`);
  if (verb === "stop") pool.stopWriterRun(run);
  if (verb === "dismiss") store.set(dismissWriter(store.get(), run));
  wake();
  return [200, writersViewOf(store.get())];
}

/** Whether the upkeep's record in `stateDir` leaves an agent no room to file (HEY-293). */
const hasNoFilingRoom = (stateDir: string): boolean => filingRoom(loadUpkeep(stateDir)) === 0;

/**
 * A failed request asked again by a person's session (HEY-285), which the daily cap does not count since the board failed it. A tracker with no filing room still holds it (HEY-293).
 *
 * @param board the board the request is on
 * @param run the failed request's id
 * @param body the request as the route was sent it: `agent`, who asked
 */
function writerRetryRoute(board: Board, run: string, body: Json): [number, unknown] {
  const { settings, store, now, wake } = board;
  const agent = agentName(body.agent);
  if (hasNoFilingRoom(settings.stateDir)) return [429, { error: "held because the tracker is near or at its issue limit" }];
  const id = freshId(store.get(), now());
  store.set(askedAgain(store.get(), run, { agent, as: id, now: now() }));
  wake();
  return [200, takePlaceAndAnswer(board, id)];
}

/**
 * The model and effort a new-ticket request is stamped with: the saved choice's writer parts, read now, else the host file's. A machine that names no writer is said to name none,
 * though a caller that checked before it asked has already said so.
 *
 * @param parts what the request is stamped from
 * @param parts.settings the machine's ticket settings
 * @param parts.saved the saved choice, read now
 */
function writerChoice({ settings, saved }: Readonly<{ settings: TicketSettings; saved: SavedChoice }>): Readonly<{ model: string; effort: string }> {
  if (settings.writer === null) throw new Error("this machine names no tickets.writer, so it writes no tickets: name one in the host file");
  return { model: saved.writerModel ?? settings.writer.model, effort: saved.writerEffort ?? settings.writer.effort };
}

/** The fields of a person's request an agent's request may not carry: an agent's is quick and auto placed, with nothing for the writer to be told to place. */
const PERSON_ONLY_FIELDS = ["repo", "project", "goal", "priority", "parent", "queueAfter"] as const;

/**
 * An agent's new-ticket request (`agent` in the body): checked against the agent filing hold, queued as a quick, auto placed request stamped with who asked, and answered as the list with the new run's `id`. A request the
 * hold stops is answered 429 with its sentence, and nothing is queued. Throws naming the field at fault.
 * @param board the board the request is queued on
 * @param body the request as the route was sent it
 * @param request the request's text, trimmed
 */
function agentWriterRequest(board: Board, body: Json, request: string): [number, unknown] {
  const { deps, settings, store, now, wake } = board;
  const agent = agentName(body.agent);
  if (body.mode !== undefined && body.mode !== "quick") throw new Error("an agent's request has mode \"quick\": a grill needs a person's terminal");
  if (body.placement !== undefined && body.placement !== "auto") throw new Error("an agent's request has placement \"auto\": placing a ticket by hand needs a person's form");
  const named = PERSON_ONLY_FIELDS.filter((field) => body[field] !== undefined);
  if (named.length > 0) throw new Error(`an agent's request names no ${named.join(", ")}: the writer places its tickets`);
  const queued = queueAgentWriterRequest({ settings, store, choice: () => readChoice(deps.choicePath), now, wake },
    { request, agent, ledger: loadLedger(settings.stateDir), trackerFull: hasNoFilingRoom(settings.stateDir) });
  return "held" in queued ? [429, { error: queued.held.text }] : [200, takePlaceAndAnswer(board, queued.id)];
}

/**
 * Take one place of the tracker's filing room for the queued agent's request `id` until the next count (HEY-293), and answer the list of `board`'s requests with it. A record that cannot be written is said in the board's
 * log, and the request stays queued.
 * @param board the board the request is queued on
 * @param id the new request's id
 */
function takePlaceAndAnswer(board: Board, id: string): unknown {
  const { settings, store } = board;
  const unrecorded = noteQueued(settings.stateDir);
  if (unrecorded !== null) log(`board filing: ${unrecorded}`);
  return { ...writersViewOf(store.get()), id };
}

/**
 * The choices a new-ticket request's form made, each one checked: a repository the machine has, a priority the drafts may name, a ticket's key. The
 * fields left out are not requirements. Throws naming the field at fault.
 *
 * @param body the request's parsed body
 * @param settings the instance's settings, whose clones name the repositories
 */
function writerForm(body: Json, settings: TicketSettings): Readonly<Record<string, string | undefined>> {
  const text = (name: string): string | undefined => {
    if (body[name] === undefined || body[name] === "") return undefined;
    if (typeof body[name] !== "string") throw new Error(`${name} must be text`);
    return String(body[name]).trim() || undefined;
  };
  const repo = text("repo");
  if (repo !== undefined && !(repo in settings.clones)) throw new Error(`repo must be one of ${Object.keys(settings.clones).join(", ")}, not ${repo}`);
  const priority = text("priority");
  if (priority !== undefined && !(PRIORITIES as readonly string[]).includes(priority)) throw new Error(`priority must be one of ${PRIORITIES.join(", ")}, not ${priority}`);
  const parent = text("parent");
  if (parent !== undefined && !TICKET_KEY.test(parent)) throw new Error(`parent must be a ticket's key, such as A11-12, not ${parent}`);
  return Object.fromEntries(Object.entries({ project: text("project"), repo, goal: text("goal"), priority, parent }).filter(([, value]) => value !== undefined));
}

/**
 * Who places a new-ticket request's ticket (A11-199), from the body's `placement` and the choices `writerForm` read. A body that names no placement is read as
 * the form implies, so a caller from before placement keeps its behaviour. An `auto` request that names a choice is refused rather than dropped, so a caller
 * that thinks it placed a ticket learns it did not. Throws naming the fault.
 *
 * @param body the request's parsed body
 * @param form the choices the request's form made
 */
function writerPlacement(body: Json, form: WriterRun["form"]): Placement {
  if (body.placement === undefined) return placementOf(form);
  if (body.placement !== "auto" && body.placement !== "manual") throw new Error("placement must be \"auto\" or \"manual\"");
  if (body.placement === "auto" && placementOf(form) === "manual") {
    throw new Error("auto placement names no project, repository, goal, priority or parent: send placement manual to name them");
  }
  return body.placement;
}

/**
 * The queue defaults a request that asked "Queue them" is stamped with (A11-420): the saved choice's `model` and `effort`, read now, so a Settings change reaches the next request and
 * this one keeps its own, and planned first. Undefined for a request that keeps its tickets in the backlog. Throws naming the allowed values for any other `after`.
 *
 * @param body the request's parsed body, whose `after` says where its tickets go
 * @param saved the saved choice the queue defaults are read from
 */
function queueAfterOf(body: Json, saved: SavedChoice): QueueAfter | undefined {
  const after = body.after === undefined ? "backlog" : body.after;
  if (!(AFTER_WRITING as readonly unknown[]).includes(after)) throw new Error(`after must be ${AFTER_WRITING.map((value) => `"${value}"`).join(" or ")}, not ${JSON.stringify(after)}`);
  return after === "queue" ? { model: saved.model, effort: saved.effort, plan: true } : undefined;
}

/**
 * The POST routes that queue tickets, save the choice and settings, change the queue's pause and cap, and mint the terminal's pairing code.
 *
 * @param board the board the routes act on
 * @param method the request's method
 * @param path the request's path
 * @param body the request's parsed body
 */
async function postRoute(board: Board, method: string, path: string, body: Json): Promise<[number, unknown] | undefined> {
  if (method !== "POST") return undefined;
  if (path === "/api/terminal-pair") return terminalPairRoute(board);
  if (path === "/api/terminal-run") return [200, await terminalRunFor(board, body)];
  if (path === "/api/queue") return queueRoute(board, body);
  if (path === "/api/queue-children") return queueChildrenRoute(board, body);
  if (path === "/api/choice") return choiceRoute(board, body);
  if (path === "/api/publish") return publishRoute(board, body);
  if (path === "/api/paused") return pausedRoute(board, body);
  if (path === "/api/interventions") return [200, recordFix(board, body)];
  if (path === "/api/max") return maxRoute(board, body);
  return undefined;
}

/**
 * The terminal's pairing code (A11-93): minted here, on the terminal's own machine, and handed to the page's service only for a paired browser that follows a worker link.
 *
 * @param board the board the code is minted for
 */
async function terminalPairRoute(board: Board): Promise<[number, unknown]> {
  const { deps, settings } = board;
  if (deps.mintTerminal !== undefined) return [200, await deps.mintTerminal()];
  const machineName = await servedName(deps.exposure);
  return [200, await mintTerminalCode(settings, localTerminalPort(settings.terminal, machineName), { home: homedir(), read: readOrNull, request: fetch, timeoutMs: TERMINAL_PAIR_MS })];
}

/**
 * The queue's tickets: checked as the board checks them wherever it queues, then queued again on the request's choice, and answered as the queue's view with each ticket's choice.
 * A body with `by: "operator"` is the operator run's (HEY-324): the runs it adds are logged as queued by the board.
 *
 * @param board the board the tickets are queued on
 * @param body the request as the route was sent it
 */
async function queueRoute(board: Board, body: Json): Promise<[number, unknown]> {
  const { queueTickets } = board;
  const choice = validRunChoice(body);
  const keys = Array.isArray(body.keys) ? body.keys.map(String) : [];
  const taken = await checkedForQueue(board, keys);
  if (taken.refusal !== null) return [taken.refusal.status, { error: taken.refusal.error }];
  const origin: QueuedOrigin | undefined = body.by === "operator" ? { by: "board", reason: "operator" } : undefined;
  const choices = queueTickets(taken.tickets, choice, { plan: body.plan === true, again: true, keepExisting: body.keepExisting === true, origin });
  return [200, { ...queueView(board), choices }];
}

/** The keys that are or have been on the board of `queue`: queued or running now, or with a run log. PURE. */
const keysOnBoard = (queue: Queue): ReadonlySet<string> => new Set([...queue.entries.map(({ ticket }) => ticket.key), ...Object.keys(queue.runLog ?? {})]);

/**
 * A parent is never queued itself (`queue.ts`'s `refuseParents`): this queues its open sub-issues in its place (A11-76). The parent is read afresh, so a sub-issue finished since the
 * list was read is not queued; one the list holds is not read again. The order is the tracker's blocking relations among them where it can say, or identifier order, which the answer's
 * note then names. A sub-issue that is itself a parent is left out, and named: its own row offers its children. One already on the queue keeps its place.
 *
 * @param board the board the sub-issues are queued on
 * @param body the request as the route was sent it
 */
async function queueChildrenRoute(board: Board, body: Json): Promise<[number, unknown]> {
  const { queueTickets } = board;
  const choice = validRunChoice(body);
  const key = String(body.key ?? "");
  const children = await openChildren(board, key);
  const { tickets, nested, note } = await subIssueTickets(board, key, children);
  const taken = await refuseTaken(board, tickets);
  if (taken.refusal !== null) return [taken.refusal.status, { error: taken.refusal.error }];
  queueTickets(taken.tickets, choice, { plan: body.plan === true });
  const view: QueueChildrenView = { queue: queueView(board), keys: taken.tickets.map((ticket) => ticket.key), note: childrenNote(note, nested) };
  return [200, view];
}

/**
 * The parent's open sub-issues, as the tracker reads them now: a ticket the tracker has none of, and one with no open sub-issue, throw as the route says.
 *
 * @param board the board the tracker is read through
 * @param key the parent's key
 */
async function openChildren(board: Board, key: string): Promise<readonly string[]> {
  const parent = await board.source.read(key);
  if (parent === null) throw new Error(`no ticket ${key}`);
  const children = parent.children ?? [];
  if (children.length === 0) throw new Error(`${key} has no open sub-issues: queue it as it is`);
  return children;
}

/**
 * The parent's open sub-issues read as tickets, in the order the tracker's blocking relations give them, with the ones that are themselves parents named: their own rows offer their children.
 *
 * @param board the board the tracker is read through
 * @param key the parent's key
 * @param children the parent's open sub-issue keys
 */
async function subIssueTickets(board: Board, key: string, children: readonly string[]): Promise<Readonly<{ tickets: Ticket[]; nested: readonly string[]; note: string | null }>> {
  const { source } = board;
  const order = childOrder(children, source.blockers ? await source.blockers(children) : null);
  const read: Ticket[] = [];
  for (const child of order.keys) read.push(await queuedTicket(board, child, key));
  const nested = read.filter((ticket) => (ticket.children?.length ?? 0) > 0).map((ticket) => ticket.key);
  return { tickets: read.filter((ticket) => !nested.includes(ticket.key)), nested, note: order.note };
}

/**
 * The answer's note: the tracker's note on the order, and the parents left out of the queue and why, joined, or null when there is neither.
 *
 * @param note the tracker's note on the order
 * @param nested the sub-issues that are themselves parents
 */
function childrenNote(note: string | null, nested: readonly string[]): string | null {
  const left = nested.length === 0 ? null : `${nested.join(", ")} ${nested.length === 1 ? "is itself a parent" : "are themselves parents"}, so not queued: queue ${nested.length === 1 ? "its" : "their"} children from ${nested.length === 1 ? "its" : "their"} own row`;
  return [note, left].filter((part) => part !== null).join("; ") || null;
}

/**
 * The saved choice with the parts the request names changed. Only the part named is changed, so two pages open at once cannot undo each other's other half.
 *
 * @param board the board the choice is saved on
 * @param body the request as the route was sent it
 */
async function choiceRoute(board: Board, body: Json): Promise<[number, unknown]> {
  const { deps } = board;
  const change = validChange(body, ["model", "effort", "planModel", "planEffort", "writerModel", "writerEffort"]);
  if (Object.keys(change).length === 0) throw new Error("name a model or an effort to change");
  const choice = applyChange(readChoice(deps.choicePath), change);
  writeChoice(deps.choicePath, choice);
  const view: ChoiceView = { choice };
  return [200, view];
}

/**
 * The queue published: its tickets handed to the publisher, when this machine names one.
 *
 * @param board the board the queue is published on
 * @param body the request as the route was sent it
 */
async function publishRoute(board: Board, body: Json): Promise<[number, unknown]> {
  const { settings, store, now, wake } = board;
  if (settings.publish === null) throw new Error("this machine names no tickets.publish (or its publisher is disabled), so it publishes nothing");
  store.set(queuePublish(store.get(), Array.isArray(body.keys) ? body.keys.map(String) : [], now(), settings.publishWhen));
  wake();
  return [200, queueView(board)];
}

/**
 * The queue paused or resumed, as the request says.
 *
 * @param board the board the queue is paused on
 * @param body the request as the route was sent it
 */
async function pausedRoute(board: Board, body: Json): Promise<[number, unknown]> {
  const { store, wake } = board;
  if (typeof body.paused !== "boolean") throw new Error("paused must be true or false");
  store.set(body.paused ? pauseQueue(store.get()) : resumeQueue(store.get()));
  wake();
  return [200, queueView(board)];
}

/**
 * The queue's cap, set by hand.
 *
 * @param board the board the cap is set on
 * @param body the request as the route was sent it
 */
async function maxRoute(board: Board, body: Json): Promise<[number, unknown]> {
  const { store, wake } = board;
  store.set(setMax(store.get(), Number(body.max)));
  wake();
  return [200, queueView(board)];
}

/**
 * The name the exposure answers to on this machine, or null when it has none: an exposure that serves nothing is not asked.
 *
 * @param exposure the enabled exposure plugin, or none when there is none
 */
async function servedName(exposure: Exposure | undefined): Promise<string | null> {
  return exposure === undefined || exposure.ports() === null ? null : exposure.machineName();
}

/**
 * The choice with `change` made to it. A writer part changed to "" is cleared, so the file names no value for it again.
 *
 * @param choice the saved choice before the change
 * @param change the parts to change, each with its new value
 */
function applyChange(choice: SavedChoice, change: Partial<SavedChoice>): SavedChoice {
  const { writerModel, writerEffort, ...kept } = { ...choice, ...change };
  return { ...kept, ...(writerModel ? { writerModel } : {}), ...(writerEffort ? { writerEffort } : {}) };
}

/**
 * Written beside the file and renamed over it, so the request thread, which reads it for `/api/config`, never reads half of it.
 *
 * @param path the saved choice's file
 * @param choice the choice to save
 */
function writeChoice(path: string, choice: SavedChoice): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.next`, `${JSON.stringify(choice)}\n`);
  renameSync(`${path}.next`, path);
}

function validRunChoice(body: Json): RunChoice {
  const model = String(body.model ?? "");
  const effort = String(body.effort ?? "");
  checkModel(model);
  checkEffort(effort);
  return { model, effort };
}

function checkEffort(effort: string): void {
  if (!EFFORTS.includes(effort)) throw new Error(`effort must be one of ${EFFORTS.join(", ")}`);
}

function checkModel(model: string): void {
  if (!MODELS.includes(model)) throw new Error(`model must be one of ${MODELS.join(", ")}`);
}

/**
 * A chairman session's fix made by hand, counted with the Needs-you cards in the health number (A11-257). The tally is a count: what was fixed is required, so a fix is never recorded blind, and `key` is the ticket
 * it was for, when it was for one. The board's log keeps both words, since the tally keeps neither. Answers the view after it.
 *
 * @param board the board whose queue is counted
 * @param board.store the queue's store, which the fix is counted in
 * @param board.now the clock the fix is counted at
 * @param body the request's body, with the `what` fixed and an optional `key`
 */
function recordFix({ store, now }: Pick<Board, "store" | "now">, body: Json): InterventionsView {
  if (typeof body.what !== "string" || body.what.trim() === "") throw new Error("say what was fixed by hand: { \"what\": \"<what>\", \"key\": \"<ticket, optional>\" }");
  if (body.key !== undefined && typeof body.key !== "string") throw new Error("key must be a ticket key, or left out");
  store.set(countFix(store.get(), now()));
  process.stderr.write(`ticket:serve: a fix made by hand is counted${body.key === undefined ? "" : ` for ${body.key}`}: ${body.what.trim()}\n`);
  return interventionsView(store.get(), now());
}

/**
 * What the board is told of the update: the version this instance runs, the breaking update that drains, read from the drain record each time it is asked (A11-169), and `next`, the version a
 * normal or breaking update is moving to while `atomaut update` holds its lock (A11-217), which the page reads to know a restart is an update's. A checkout install has no tool folder, so no `next`.
 * A folder that cannot be read while an update builds does not fail the queue read, so the page then has no target.
 *
 * @param deps the dependencies the board was made with
 * @param store the queue's store, read for the drain's note
 */
function updateReader(deps: BoardDeps, store: Pick<Board["store"], "get">): Board["update"] {
  const drainStore = deps.poolDeps?.drain ?? defaultDrainStore();
  const version = deps.version === undefined ? runningToolVersion() : deps.version;
  const reads = toolFolderReads(toolDir(process.env, homedir()));
  const next = deps.next ?? (() => nextVersion(version, reads));
  const nextOrNull = (): string | null => {
    try {
      return next();
    } catch {
      return null;
    }
  };
  return () => ({ version, note: updateNoteOf(drainStore.read(), store.get()), next: nextOrNull() });
}

/**
 * The daily retro's sweep over a board made by {@link createBoard} (A11-432): it reads the queue's run logs and asks `claude` without holding the loop. `serve` schedules it with the feedback sweeps.
 *
 * @param board the board whose store is read
 * @param deps the dependencies the board was made with
 */
export function retroOf(board: Pick<ReturnType<typeof createBoard>, "store">, deps: BoardDeps): () => Promise<void> {
  const { settings } = deps;
  return retroSweep({
    on: () => settings.lessons === true, stateDir: settings.stateDir, runLog: () => board.store.get().runLog ?? {}, ask: askClaude(realExecAsync, settings.stateDir),
    now: deps.now ?? Date.now, log: (line) => process.stderr.write(`ticket:serve: ${line}\n`),
  });
}

/**
 * The sweep over a ticket that holds queued runs back, is In Progress and has no run (A11-347), over a board made by {@link createBoard}: it completes the ticket whose pull requests all merged, one of them closing it, and queues
 * any other on the saved choice. `serve` schedules it with the feedback sweeps (`startFeedbackSweeps`).
 *
 * @param board the board's store and its queue add
 * @param deps the dependencies the board was made with
 */
export function idleBlockersOf(board: Pick<ReturnType<typeof createBoard>, "store" | "queueTickets">, deps: BoardDeps): () => Promise<void> {
  const { settings, source } = deps;
  return idleBlockerSweep({
    source, store: board.store, queueTickets: board.queueTickets, takenStates: settings.takenStates, claimant: () => claimantOf(settings),
    runChoice: () => { const { model, effort } = readChoice(deps.choicePath); return { model, effort }; }, log: (line) => process.stderr.write(`ticket:serve: ${line}\n`),
  });
}

/**
 * The idle fill's sweep (A11-559), over a board made by {@link createBoard}: free slots that have stayed free for more than 15 minutes with nothing queued able to start are filled from the tracker's ready tickets, by priority then age,
 * on the saved choice, within `tickets.idleFill.perDay` a UTC day. `serve` schedules it with the feedback sweeps (`startFeedbackSweeps`).
 * @param board the board's store, its one queue add and its pool
 * @param deps what the board was made with: the tracker, the settings, the clock, the saved choice's file and the pool's host reading
 */
export function idleFillOf(board: Pick<ReturnType<typeof createBoard>, "store" | "queueTickets" | "pool">, deps: BoardDeps): () => Promise<void> {
  const { settings, source } = deps;
  const host = deps.poolDeps?.load ?? (() => ({ load: loadavg()[0], cores: availableParallelism() }));
  return idleFillSweep({
    source, parked: () => parkedKeys(settings.stateDir), store: board.store, queueTickets: board.queueTickets, settings: () => settings.idleFill, ticketLabel: () => trackerLabelOf(settings), clones: () => Object.keys(settings.clones),
    takenStates: settings.takenStates, claimant: () => claimantOf(settings), host, held: () => (board.pool.held?.() ?? null) !== null || board.pool.holdsForPressure?.() === true, now: deps.now ?? Date.now, ledger: fileLedger(settings.stateDir),
    runChoice: () => { const { model, effort } = readChoice(deps.choicePath); return { model, effort }; },
    signals: (signals) => setSignals(settings.stateDir, "idle-fill", signals), log: (line) => process.stderr.write(`ticket:serve: ${line}\n`),
  });
}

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
 * @param deps the dependencies the board was made with
 */
export function unroutedWaitsOf(board: Pick<ReturnType<typeof createBoard>, "store">, deps: BoardDeps): WaitSweep {
  return boardUnroutedWaits({ store: board.store, source: deps.source, queuePath: deps.queuePath, stateDir: deps.settings.stateDir, now: deps.now ?? Date.now });
}

/**
 * The sweep that turns a Dependabot major, or a group that stays red, into a ticket by the writer path (A11-255), over a board made by {@link createBoard}. `serve` schedules it with the feedback sweeps
 * (`startFeedbackSweeps`).
 *
 * @param board the board's store, its queue add and its wake
 * @param deps the dependencies the board was made with
 * @param waits the wait sweep whose requests this sweep also asks the writer for
 */
export function dependencyUpdatesOf(board: Pick<ReturnType<typeof createBoard>, "store" | "queueTickets" | "wake">, deps: BoardDeps, waits?: Pick<WaitSweep, "requests">): () => Promise<void> {
  const { settings, source, codeHost, queuePath, repositories } = deps;
  return boardDependencySweep({ settings, source, codeHost, queuePath, repositories, store: board.store, queueTickets: board.queueTickets, wake: board.wake, choice: () => readChoice(deps.choicePath), now: deps.now ?? Date.now, ...(waits === undefined ? {} : { moreRequests: waits.requests }) });
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  serve().catch((err) => {
    process.stderr.write(`ticket:serve: ${String((err as Error)?.message ?? err)}\n`);
    process.exit(startExitCode(err));
  });
}
