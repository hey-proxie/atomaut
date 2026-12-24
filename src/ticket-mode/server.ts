#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: ticket:serve -- ticket mode's instance on 127.0.0.1: the queue, the pool of workers and their API, with no page. `ticket:ui` is the page
import { realpathSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { availableParallelism, constants, loadavg } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { attempt } from "../lib/attempt.ts";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { boardKey, boardKeyPath } from "./board-key.ts";
import { activatePlugins, realPluginDeps } from "../plugins/active.ts";
import { defaultCatalog } from "../plugins/registry.ts";
import { startsReviewers } from "./pool.ts";
import { gateReviewJudge, loadReviewerGate, warmOrigins } from "./reviewer-port.ts";
import { reviewingBeforeActivation } from "../plugins/reviewing-helpers.ts";
import { defaultHerdr } from "./pool-herdr.ts";
import { log } from "./pool-state.ts";
import { type RunChoice } from "./queue/queue-entries-and-outcomes.ts";
import { claimantOf, readTicketSettings, type TicketSettings } from "./settings.ts";
import { liveServeCheck } from "./pool-exposure.ts";
import { hostFileReadable } from "./host-file-check.ts";
import { liveHostAlertReads } from "./host-alerts.ts";
import { liveMemorySeams } from "./host-memory/reading.ts";
import { readChoice } from "./read-routes.ts";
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
import type { KeySource } from "./host-pressure/run-keys.ts";
import { Jobserver, unitOfProcess } from "./jobserver/service.ts";
import { type PressureRead, pressureRead } from "./host-route.ts";
import { privateBase } from "../private-tmp.ts";
import { LEGACY_TMP_ROOT } from "./legacy-tmp.ts";
import { liveProcessSeams, liveScopeSeams } from "./run-scope/live.ts";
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
import { operatorOf } from "./operator/sweep.ts";
import { realExecAsync } from "../plugins/real-seams.ts";
import { parkedKeys } from "./board-filing/descent/chains.ts";
import { boardUnroutedWaits, type WaitSweep } from "./unrouted-waits/board.ts";
import { startHealth } from "./health-route.ts";
import { CLOSES_WAIT_MS, STARTS_WAIT_MS, untilNoneStarting } from "./shutdown-wait.ts";
import { startingRunCount } from "./queue/queue-readopt.ts";
import { startBoardThread } from "./board-thread.ts";
import { startChangeHints } from "./change-hints/start.ts";
import { sourceBook, type SourceBook } from "./change-hints/source-book.ts";
import { declaredRepositories } from "./change-hints/declared.ts";
import { startExitCode } from "./start-exit.ts";
import { historySweep } from "./queue-store/history.ts";
import { flushAtExit } from "./queue-store/store.ts";
import { REQUEST_THREAD } from "./thread-messages.ts";
import { toolVersionOf } from "../plugins/health-read.ts";
import { agentOrgVersionDefault } from "./plugin-contract.ts";
import { servedFigures } from "./reliability/served.ts";
import type { BoardDeps } from "./server/board-types.ts";
import { createBoard } from "./server/create-board.ts";
import { checkGhWrapperAtStart } from "./server/start-up-check.ts";
import { FEEDBACK_MS, REVIEW_START_MS, startFeedbackSweeps, TRACKER_MS } from "./server/feedback-sweeps.ts";

export type { QueueEntryView, QueueListEntry, QueueView, RunDetailEntry } from "./queue-view.ts";
export { holdsKey, type ConfigView, type PickView, type ProjectView, type SavedChoice, type TicketsPageView, type TicketView, type WritersView } from "./read-routes.ts";
export { checkGhWrapperAtStart, createBoard, FEEDBACK_MS, REVIEW_START_MS, startFeedbackSweeps, TRACKER_MS, type BoardDeps };
export type { ChoiceView } from "./server/saved-choice.ts";
export type { QueueChildrenView } from "./server/queue-requests.ts";
export type { Sweeping } from "./server/feedback-sweeps.ts";
export { STOPPED_BEFORE_QUEUEING } from "./server/queue-taken.ts";
export { runNodeProgram } from "./server/start-up-check.ts";

const TICK_MS = 30_000;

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
  const active = await activatePlugins(settings.providers, defaultCatalog(), { deps: realPluginDeps({ env: process.env, stateDir: settings.stateDir, pick: settings.pick, clones: settings.clones, review: gateReviewJudge, reviewing, recordCalls: true }) });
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
