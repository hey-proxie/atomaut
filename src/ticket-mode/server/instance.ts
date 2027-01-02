/**
 * What `ticket:serve` makes before it starts anything: the plugins, the pressure guard and the board.
 */
import { availableParallelism, loadavg } from "node:os";
import { join } from "node:path";

import { startBackgroundWrites } from "../../lib/state-files/kept-writes.ts";
import { activatePlugins, realPluginDependencies } from "../../plugins/active.ts";
import { reviewingBeforeActivation } from "../../plugins/handed-to-plugins/reviewing-helpers.ts";
import { startProgramThread } from "../../plugins/programs/program-thread.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import { slotDirectory } from "../../suite-slots/suite-slots-program.ts";
import { privateBase } from "../../test-host/private-temporary.ts";
import { liveAutoUpdateSeams } from "../auto-update-watch/reads.ts";
import { defaultDoctor } from "../board-routes/doctor-route.ts";
import { pressureRead } from "../board-routes/host-route.ts";
import type { PressureReader } from "../board-routes/host-route.types.ts";
import { liveClaudeLoginReads } from "../claude-account/claude-login.ts";
import { liveCompetitionSeams } from "../competition/board/live-seams.ts";
import { doctorRowsSeam } from "../doctor-rows/write.ts";
import { fleetStatusVia } from "../fleet-boxes/read.ts";
import { fleetTrialVia } from "../fleet-trial-waits/call.ts";
import type { HostView } from "../host-pressure/admission.types.ts";
import { heldLoadAfter } from "../host-pressure/state.ts";
import { memoryPlaceOf } from "../memory-folder/place.ts";
import { paperworkViaCommand } from "../paperwork/command-read.ts";
import { liveServeCheck } from "../pool/pool-exposure.ts";
import { defaultHerdr } from "../pool/pool-herdr.ts";
import { log } from "../pool/pool-state.ts";
import type { RunChoice } from "../queue/queue-entries-and-outcomes.ts";
import { startBackgroundCheckpoints } from "../queue-store/database.ts";
import { flushAtExit } from "../queue-store/store.ts";
import { readChoice } from "../read-routes.ts";
import { servedFigures } from "../reliability/served.ts";
import { boardKey, boardKeyPath } from "../remote-access/board-key.ts";
import { doesStartReviewers } from "../reviewer-port/concern-states.ts";
import { gateReviewJudge } from "../reviewer-port/gate-modules.ts";
import { realOriginRun } from "../reviewer-port/reviewer-port/clone-repositories.ts";
import { liveHostAlertReads } from "../run-environment/host-alerts/machine-reads.ts";
import { isHostFileReadable } from "../run-environment/host-file-check.ts";
import { LEGACY_TMP_ROOT } from "../run-environment/legacy-temporary.ts";
import { paneScoper } from "../run-scope/cap-pane.ts";
import { liveProcessSeams, liveScopeSeams } from "../run-scope/live.ts";
import { liveScopeFiguresReads, scopeFiguresSeam } from "../scope-figures/write.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import { claimantOf } from "../settings/instance-identity.ts";
import { liveUnitsDownSeams } from "../units-down/live.ts";
import { defaultGit } from "../worktree-ready/worktree.ts";
import type { BoardDependencies, PoolDependenciesRest } from "./board-types.types.ts";
import { createBoard } from "./create-board.ts";
import type { ActivationSeams, Around, Board, BoardPaths, GuardedBoard, Instance, InstanceMonitors, Live, MadeBoardDependencies, PoolInputs, PressureParts, ReviewersSeen } from "./instance.types.ts";
import { pressureGuardOf } from "./pressure-guard.ts";

type Plugins = Awaited<ReturnType<typeof activateForBoard>>;

/**
 * The reliability watches read the figures `/api/health` serves, and their reader is pointed at the board only once the board is made, as the pool is made inside it.
 *
 * @param settings the board's settings
 * @param monitors what is already watching the process
 * @param monitors.load the board's own load
 * @param monitors.health what `/api/health` serves
 */
export async function makeInstance(settings: TicketSettings, { load, health }: InstanceMonitors): Promise<Instance> {
  const plugins = await activateForBoard(settings);
  const live: Live = { thread: null, stopHints: () => undefined, isStopping: false };
  const served = servedFigures();
  startOffTheThread();
  const { boardDeps, jobserver } = boardDependenciesOf(settings, plugins, { load, served, live, board: () => board });
  const board: Board = createBoard(boardDeps);
  flushAtExit(board.store, log);
  served.pointAt(board, health.view, Date.now() - process.uptime() * 1000);
  return { settings, health, board, boardDeps, jobserver, live };
}

/** What waits on the drive leaves the board's thread from here on (HEY-490): state-file writes, program starts and the database's checkpoint. Before the board is made, since making it opens the database. */
function startOffTheThread(): void {
  startBackgroundWrites(log);
  startProgramThread();
  startBackgroundCheckpoints(log);
}

/**
 * The reviewer's `load()` returns its refusal rather than throwing it, since the pool asks it why it cannot start here.
 *
 * @param settings the board's settings
 */
async function activateForBoard(settings: TicketSettings) {
  const reviewerHeads = new Map<string, string>();
  const reviewerSeen = new Map<string, number>();
  const active = await activeWithReviewing(settings, { heads: reviewerHeads, seen: reviewerSeen });
  const source = active.tracker();
  const codeHost = active.codeHost();
  const publisher = active.publisher() ?? undefined;
  const reviewer = active.reviewer() ?? undefined;
  if (reviewer !== undefined && doesStartReviewers(settings)) await reviewer.load();
  return { active, source, codeHost, publisher, reviewer, reviewerHeads, reviewerSeen };
}

/**
 * The plugins activated with the board's reviewing helpers: the reviewers they start get their `TMPDIR` and, where the host has it, their memory folder (HEY-487). A host that cannot be used is said once, where the
 * board's own place is made ({@link boardDependenciesOf}).
 *
 * @param settings the board's settings
 * @param reviewers what the board remembers of its reviewers
 * @param reviewers.heads the head each reviewer was started for
 * @param reviewers.seen the reviewers seen
 * @param seams what activates the plugins and what the memory place is read through, both the machine's unless a test gives others
 * @param seams.activate activates the plugins
 * @param seams.memoryHost what the memory place is read through
 * @param seams.runScopes what a reviewer's pane is scoped through
 * @param seams.herdrCall how herdr is asked for that pane's shell
 */
export async function activeWithReviewing(settings: TicketSettings, { heads, seen }: ReviewersSeen, { activate = activatePlugins, memoryHost, runScopes, herdrCall }: ActivationSeams = {}): Promise<Awaited<ReturnType<typeof activatePlugins>>> {
  const memoryFolders = memoryPlaceOf({ stateDir: settings.stateDir, say: () => undefined, seams: memoryHost?.place });
  const scopePane = paneScoper({ herdrSession: settings.herdrSession, runScopes, herdrCall });
  const { reviewing, activated } = reviewingBeforeActivation({ session: settings.herdrSession, run: defaultHerdr, clones: settings.clones, instance: claimantOf(settings), heads, seen, scopePane, tmpBase: privateBase(), memoryFolders });
  const { stateDir, pick, clones } = settings;
  const dependencies = realPluginDependencies({ env: process.env, stateDir, pick, clones, review: gateReviewJudge, reviewing, recordCalls: true });
  const active = await activate(settings.providers, defaultCatalog(), { deps: dependencies });
  activated(active);
  return active;
}

/**
 * A queue change before the request thread starts is in its first snapshot, which is why `thread?.queueChanged()` is optional.
 *
 * @param settings the board's settings
 * @param plugins what was activated for the board
 * @param around what the board is made with besides them
 */
export function boardDependenciesOf(settings: TicketSettings, plugins: Plugins, around: Around): MadeBoardDependencies {
  const { source, codeHost, active } = plugins;
  const key = boardKey(boardKeyPath(settings.stateDir));
  const paths = boardPaths(settings.stateDir);
  const memory = memoryPlaceOf({ stateDir: settings.stateDir, say: log, seams: around.memoryHost?.place });
  const { jobserver, pressure } = guardedBy(settings, around, memory?.base);
  const boardDependencies: BoardDependencies = {
    settings, source, codeHost, key, ...paths, exposure: active.exposure(), queueChanged: () => around.live.thread?.queueChanged(), budget: () => jobserver.view(), pressure,
    poolDeps: poolDependenciesOf(plugins, { jobserver, around, choicePath: paths.choicePath, fleetCommand: settings.fleetCommand, memory }),
  };
  return { boardDeps: boardDependencies, jobserver };
}

function boardPaths(stateDirectory: string): BoardPaths {
  const directory = join(stateDirectory, "tickets");
  return { queuePath: join(directory, "queue.json"), choicePath: join(directory, "choice.json") };
}

function guardedBy(settings: TicketSettings, { load, board, memoryHost }: Around, memoryBase: string | undefined): GuardedBoard {
  const guard = pressureGuardOf(settings.stateDir, board, {
    keys: () => ({ queue: board().store.get(), clones: Object.keys(settings.clones), plans: settings.planner !== null }), fleetCommand: () => settings.fleetCommand, load, memoryBase, memoryBytesUnder: memoryHost?.bytesUnder,
  });
  return { jobserver: guard.jobserver, pressure: pressureReaderOf(guard, { load, board }) };
}

/**
 * The host's pressure as `GET /api/host` says it, read from the pressure `guard` each time it is asked.
 *
 * @param guard the jobserver, the relief and the scan of the forced saves
 * @param guard.jobserver the last look at the host, its leases and runs
 * @param guard.relief the frozen runs
 * @param guard.forcedSaves what forces the disk's saves
 * @param around what the board is made with besides them
 * @param around.load the board's own load
 * @param around.board the board, once it is made
 */
export function pressureReaderOf({ jobserver, relief, forcedSaves }: PressureParts, { load, board }: Pick<Around, "load" | "board">): PressureReader {
  return () => pressureRead({ ...jobserver.hostView(), share: load.view().share ?? undefined, held: board().pool.heldForFit?.() ?? [], frozen: relief.frozen(), forcedSaves: forcedSaves.read() });
}

function poolDependenciesOf({ publisher, reviewer, reviewerHeads, reviewerSeen }: Plugins, inputs: PoolInputs): PoolDependenciesRest {
  return {
    git: defaultGit, originRun: realOriginRun, fleetStatus: fleetStatusVia({ command: inputs.fleetCommand }), fleetTrial: fleetTrialVia({ command: inputs.fleetCommand }),
    ...(publisher !== undefined && { publisher }), ...(reviewer !== undefined && { reviewer }), reviewerHeads, reviewerSeen,
    paperwork: paperworkViaCommand, ...hostSeams(),
    ...hostReadings(inputs),
    ...(inputs.memory !== undefined && { memory: inputs.memory }),
  };
}

function hostSeams() {
  return {
    serveCheck: liveServeCheck, hostAlertReads: liveHostAlertReads(), claudeLoginReads: liveClaudeLoginReads(),
    privateTmpBase: privateBase(), legacyTmp: { root: LEGACY_TMP_ROOT }, runScopes: liveScopeSeams(), hostFileReadable: isHostFileReadable, strayProcesses: liveProcessSeams(),
  };
}

/** What the board reads of its host: the looks and waits of `jobserver`, the load and health of `around`, and the model saved at `choicePath`. Exported for the test of the wiring. */
export function hostReadings({ jobserver, around, choicePath }: PoolInputs) {
  const hostView = (): HostView => jobserver.hostView();
  return {
    hostView, budgetWaits: () => jobserver.waiting(), suiteSlotDirectory: slotDirectory(), boardLoad: () => around.load.view(), autoUpdate: liveAutoUpdateSeams(), unitsDown: liveUnitsDownSeams(), ...doctorRowsSeam(process.env, defaultDoctor), ...scopeFiguresSeam(process.env, liveScopeFiguresReads()), competition: liveCompetitionSeams(),
    load: () => heldLoadAfter({ load: loadavg()[0], cores: availableParallelism() }, hostView(), Date.now()),
    healthFigures: around.served.read, runChoice: (): RunChoice => savedChoice(choicePath),
  };
}

function savedChoice(choicePath: string): RunChoice {
  const { model, effort } = readChoice(choicePath);
  return { model, effort };
}
