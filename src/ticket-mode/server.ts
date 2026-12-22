#!/usr/bin/env node
// @ts-check
// command: ticket:serve -- ticket mode's instance on 127.0.0.1: the queue, the pool of workers and their API, with no page. `ticket:ui` is the page
//
// THE INSTANCE IS THE QUEUE'S ONE WRITER. The page's service, and anything else that talks to this API, asks the server to change the queue;
// the server applies the pure transition (`queue.ts`), saves the file and wakes the pool. The pool runs in this process.
//
// IT SERVES NO PAGE, AND ANSWERS ONLY TO ITS KEY. It binds 127.0.0.1, and nothing secret goes in a URL. A script on this machine reads the
// instance's key from its mode-600 file (`board-key.ts`) and sends it as `x-ticket-token`. So does the page's service (`ui-server.ts`), which a
// browser pairs with, for this machine or for another one it reaches over SSH or https. A browser's cookie opens nothing here. A `Host` that
// is not this server's is refused, which stops a DNS-rebinding page from reaching it, and a write from another origin is refused. The Linear
// key never leaves this process.
import { realpathSync } from "node:fs";
import { constants } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { boardKey, boardKeyPath } from "./board-key.ts";
import { activatePlugins, realPluginDeps } from "../plugins/active.ts";
import { defaultCatalog } from "../plugins/registry.ts";
import { startsReviewers } from "./pool.ts";
import { gateReviewJudge, loadReviewerGate } from "./reviewer-port.ts";
import { reviewingBeforeActivation } from "../plugins/reviewing-helpers.ts";
import { defaultHerdr } from "./pool-herdr.ts";
import { log } from "./pool-state.ts";
import { type RunChoice } from "./queue/queue-entries-and-outcomes.ts";
import { claimantOf, readTicketSettings } from "./settings.ts";
import { liveServeCheck } from "./pool-exposure.ts";
import { hostFileReadable } from "./host-file-check.ts";
import { liveHostAlertReads } from "./host-alerts.ts";
import type { HostView } from "./host-pressure/admission.ts";
import { liveIgnoreSeams, writeSearchIgnores } from "./search-ignore.ts";
import { type PressureRead, pressureRead } from "./host-route.ts";
import { privateBase } from "../private-tmp.ts";
import { LEGACY_TMP_ROOT } from "./legacy-tmp.ts";
import { liveProcessSeams, liveScopeSeams } from "./run-scope/live.ts";
import { ciDaysPath } from "./ci-spend/ledger.ts";
import { ciLedgerSweep } from "./ci-spend/ledger-sweep.ts";
import { CLONE_INSTALL_MS, cloneInstallSweep } from "./clone-install/sweep.ts";
import { liveClaudeLoginReads } from "./claude-login.ts";
import { operatorOf } from "./operator/sweep.ts";
import { startHealth } from "./health-route.ts";
import { CLOSES_WAIT_MS, STARTS_WAIT_MS, untilNoneStarting } from "./shutdown-wait.ts";
import { startingRunCount } from "./queue/queue-readopt.ts";
import { readChoice } from "./read-routes.ts";
import { startBoardThread } from "./board-thread.ts";
import { startExitCode } from "./start-exit.ts";
import { flushAtExit } from "./queue-store/store.ts";
import { REQUEST_THREAD } from "./thread-messages.ts";
import { toolVersionOf } from "../plugins/health-read.ts";
import { agentOrgVersionDefault } from "./plugin-contract.ts";
import { servedFigures } from "./reliability/served.ts";
import { REVIEW_START_MS, intervalMs, startFeedbackSweeps } from "./server-m1.ts";
import type { BoardDeps } from "./server-m1.ts";
import { TRACKER_MS } from "./server-m2.ts";
import { TICK_MS, checkGhWrapperAtStart, createBoard, dependencyUpdatesOf, idleBlockersOf, idleFillOf, pressureGuardOf, retroOf, unroutedWaitsOf } from "./server-m3.ts";
export { checkGhWrapperAtStart, createBoard, dependencyUpdatesOf, idleBlockersOf, idleFillOf, retroOf, unroutedWaitsOf } from "./server-m3.ts";
export { STOPPED_BEFORE_QUEUEING, TRACKER_MS } from "./server-m2.ts";
export type { ChoiceView, QueueChildrenView } from "./server-m2.ts";
export { FEEDBACK_MS, REVIEW_START_MS, intervalMs, runNodeProgram, startFeedbackSweeps } from "./server-m1.ts";
export type { BoardDeps, Sweeping } from "./server-m1.ts";

// The reads moved to `read-routes.ts` (A11-282); the UI's client and the tests name them here.
export type { QueueEntryView, QueueListEntry, QueueView, RunDetailEntry } from "./queue-view.ts";
export { holdsKey, type ConfigView, type PickView, type ProjectView, type SavedChoice, type TicketsPageView, type TicketView, type WritersView } from "./read-routes.ts";

async function serve(): Promise<void> {
  // `--no-open` opened no browser when the instance served the page. It is still taken, so a script that passes it keeps working.
  refuseUnknownFlags(["--no-open"], { entry: import.meta.url, command: "atomaut ticket:serve" });
  // First, so every synchronous spawn from start-up on is in `/api/health`'s ledger (A11-282).
  const health = startHealth("ticket:serve");
  const settings = readTicketSettings();
  writeSearchIgnores(settings, liveIgnoreSeams((line) => void process.stderr.write(`ticket:serve: ${line}\n`)));
  // The gate's modules load only for an instance that starts reviewers or must say its open pull requests wait on one (reviews required), and before its pool is made, which reads them
  // (`reviewer-port.ts`). A reviewer plugin's own `load()` is asked below, which reads the same gate.
  if (startsReviewers(settings) || settings.reviewerRequired) await loadReviewerGate();
  // A11-84: the routing wrapper is checked, and re-rendered when it has diverged, before the pool is made (see `checkGhWrapperAtStart`).
  await checkGhWrapperAtStart();
  // The tracker and the code host are the enabled plugins' (`plugins/linear` and `plugins/github`, unless the host file names others): a plugin the loader refuses refuses the start, by name.
  // The reviewer plugin is given the board's collaborators: its herdr session, the code host it reads every pull request through (activated beside it, so asked when used) and the heads the pool
  // remembers its reviewers by.
  const reviewerHeads = new Map<string, string>();
  const reviewerSeen = new Map<string, number>();
  const { reviewing, activated } = reviewingBeforeActivation({ session: settings.herdrSession, run: defaultHerdr, clones: settings.clones, instance: claimantOf(settings), heads: reviewerHeads, seen: reviewerSeen, tmpBase: privateBase() });
  const active = await activatePlugins(settings.providers, defaultCatalog(), realPluginDeps({ env: process.env, stateDir: settings.stateDir, pick: settings.pick, clones: settings.clones, review: gateReviewJudge, reviewing, recordCalls: true }));
  activated(active);
  const source = active.tracker();
  const codeHost = active.codeHost();
  const publisher = active.publisher() ?? undefined;
  const reviewer = active.reviewer() ?? undefined;
  // The reviewer reads the gate before the pool is made, which asks it why it cannot start here (a host with no `primary`): `load` keeps that refusal rather than throwing it.
  if (reviewer !== undefined && startsReviewers(settings)) await reviewer.load();
  const key = boardKey(boardKeyPath(settings.stateDir));
  const dir = join(settings.stateDir, "tickets");
  const paths = { queuePath: join(dir, "queue.json"), choicePath: join(dir, "choice.json") };
  // The request thread is told of every queue change once it runs; a change before it starts is in its first snapshot.
  let thread: ReturnType<typeof startBoardThread> | null = null;
  // The reliability watches read the figures `/api/health` serves (A11-366), which are worked out from the board once it is made: the pool is made inside it, so it is given a reader that is pointed at them below.
  const served = servedFigures();
  const savedChoice = (): RunChoice => { const { model, effort } = readChoice(paths.choicePath); return { model, effort }; };
  const { jobserver, relief } = pressureGuardOf(settings.stateDir, () => board, { keys: () => ({ queue: board.store.get(), clones: Object.keys(settings.clones), plans: settings.planner !== null }), fleetCommand: () => settings.fleetCommand });
  const hostView = (): HostView => jobserver.hostView();
  const pressure = (): PressureRead => pressureRead({ ...hostView(), held: board.pool.heldForFit?.() ?? [], frozen: relief.frozen() });
  const boardDeps: BoardDeps = { settings, source, codeHost, key, ...paths, exposure: active.exposure(), queueChanged: () => thread?.queueChanged(), budget: () => jobserver.view(), pressure,
    poolDeps: { ...(publisher === undefined ? {} : { publisher }), ...(reviewer === undefined ? {} : { reviewer }), reviewerHeads, reviewerSeen, serveCheck: liveServeCheck, hostAlertReads: liveHostAlertReads(), claudeLoginReads: liveClaudeLoginReads(), privateTmpBase: privateBase(), legacyTmp: { root: LEGACY_TMP_ROOT }, runScopes: liveScopeSeams(), hostFileReadable, strayProcesses: liveProcessSeams(), hostView,
      healthFigures: served.read, runChoice: savedChoice } };
  const board = createBoard(boardDeps);
  flushAtExit(board.store, log);
  served.pointAt(board, health.view, Date.now() - process.uptime() * 1000);
  await jobserver.start();
  // The request thread kills the checks it started before the instance ends: its own exit handlers do not run when this thread exits.
  // The runs that are still starting are waited for first (A11-363): an instance that ends while a run's agent is not open yet leaves herdr nothing to list, and the next one queues the run again. No run starts
  // meanwhile. A second signal is a person who will not wait, and stops at once.
  let stopping = false;
  const endNow = (signal: "SIGINT" | "SIGTERM" | "SIGHUP"): Promise<void> => Promise.all([thread?.stop(), jobserver.close()]).then(() => {}).finally(() => process.exit(128 + constants.signals[signal]));
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => {
      if (stopping) return void endNow(signal);
      stopping = true;
      board.pool.endStarts?.();
      void untilNoneStarting({ starting: () => startingRunCount(board.store.get()) })
        .then((left) => { if (left > 0) process.stderr.write(`ticket:serve: ${left} run${left === 1 ? " was" : "s were"} still starting after ${STARTS_WAIT_MS / 1000} s, so the instance stops anyway\n`); })
        .then(() => board.pool.settleCloses?.(CLOSES_WAIT_MS))
        .finally(() => endNow(signal));
    });
  }
  await board.pool.ensureSession();
  await board.pool.reconcile();
  // The HTTP server runs on the request thread (A11-282), so the pool's synchronous calls below hold no request. This thread stays the queue's one writer.
  health.counting(() => codeHost.readCallCounts?.() ?? null);
  thread = startBoardThread({ board, health: health.view, terminal: settings.terminal,
    data: { role: REQUEST_THREAD, settings, key, claimant: claimantOf(settings), paths, toolVersion: toolVersionOf(), agentOrgVersion: agentOrgVersionDefault() },
    start: (workerData) => new Worker(new URL("./request-thread.ts", import.meta.url), { workerData }),
    listening: (port) => {
      process.stdout.write(`ticket mode instance: 127.0.0.1:${port}, which serves no page\n  open the board: atomaut ticket:ui\n`
        + `  watch the workers: herdr session attach ${settings.herdrSession}\n  worktrees under ${settings.worktreeRoot}\n`);
    } });
  setInterval(() => { void board.pool.tick(); }, intervalMs(process.env, "TICK_MS", TICK_MS));
  void board.pool.refreshTracker();
  setInterval(() => { void board.pool.refreshTracker(); }, intervalMs(process.env, "TRACKER_MS", TRACKER_MS));
  const unroutedWaits = unroutedWaitsOf(board, boardDeps);
  startFeedbackSweeps(board.pool, (run, ms) => { setInterval(run, intervalMs(process.env, ms === REVIEW_START_MS ? "REVIEW_START_MS" : ms === CLONE_INSTALL_MS ? "CLONE_INSTALL_MS" : "FEEDBACK_MS", ms)); }, { dependencyUpdates: dependencyUpdatesOf(board, boardDeps, unroutedWaits), unroutedWaits: unroutedWaits.sweep, idleBlockers: idleBlockersOf(board, boardDeps), idleFill: idleFillOf(board, boardDeps), retro: retroOf(board, boardDeps), operator: operatorOf(boardDeps),
    ciLedger: ciLedgerSweep({ path: ciDaysPath(settings.stateDir), queue: board.store.get, now: boardDeps.now ?? Date.now }),
    cloneInstall: cloneInstallSweep({ clones: () => settings.clones }) });
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  serve().catch((err) => {
    process.stderr.write(`ticket:serve: ${String((err as Error)?.message ?? err)}\n`);
    process.exit(startExitCode(err));
  });
}
