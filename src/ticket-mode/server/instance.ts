/**
 * What `ticket:serve` makes before it starts anything: the plugins, the pressure guard and the board.
 */
import { paperworkViaCommand } from "../paperwork/command-read.ts";
import { availableParallelism, loadavg } from "node:os";
import { join } from "node:path";
import { activatePlugins, realPluginDeps } from "../../plugins/active.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import { reviewingBeforeActivation } from "../../plugins/reviewing-helpers.ts";
import { privateBase } from "../../test-host/private-tmp.ts";
import { liveAutoUpdateSeams } from "../auto-update-watch/reads.ts";
import type { BoardLoad } from "../board-load/board-load.ts";
import { boardKey, boardKeyPath } from "../remote-access/board-key.ts";
import { liveClaudeLoginReads } from "../claude-account/claude-login.ts";
import type { startBoardThread } from "../board-thread.ts";
import type { startHealth } from "../health-route.ts";
import { liveHostAlertReads } from "../run-environment/host-alerts.ts";
import { hostFileReadable } from "../run-environment/host-file-check.ts";
import type { HostView } from "../host-pressure/admission.types.ts";
import { heldLoad } from "../host-pressure/state.ts";
import { pressureRead } from "../board-routes/host-route.ts";
import type { PressureRead } from "../board-routes/host-route.types.ts";
import type { Jobserver } from "../jobserver/service.ts";
import { LEGACY_TMP_ROOT } from "../run-environment/legacy-tmp.ts";
import { liveServeCheck } from "../pool/pool-exposure.ts";
import { defaultHerdr } from "../pool/pool-herdr.ts";
import { log } from "../pool/pool-state.ts";
import { startsReviewers } from "../pool/pool.ts";
import { type RunChoice } from "../queue/queue-entries-and-outcomes.ts";
import { flushAtExit } from "../queue-store/store.ts";
import { readChoice } from "../read-routes.ts";
import { servedFigures } from "../reliability/served.ts";
import { gateReviewJudge, realOriginRun } from "../reviewer-port/reviewer-port.ts";
import { fleetStatusVia } from "../fleet-boxes/read.ts";
import { liveProcessSeams, liveScopeSeams } from "../run-scope/live.ts";
import { claimantOf, type TicketSettings } from "../settings/settings.ts";
import { liveUnitsDownSeams } from "../units-down/live.ts";
import type { BoardDeps, PoolDepsRest } from "./board-types.ts";
import { defaultGit } from "../worktree-ready/worktree.ts";
import { createBoard } from "./create-board.ts";
import { pressureGuardOf } from "./pressure-guard.ts";

type Board = ReturnType<typeof createBoard>;
type Health = ReturnType<typeof startHealth>;
type Served = ReturnType<typeof servedFigures>;

/** What the instance sets only once it is serving, and what is read of it before then. */
export type Live = { thread: ReturnType<typeof startBoardThread> | null; stopHints: () => void; isStopping: boolean };

/** A made instance, not yet serving. */
export type Instance = Readonly<{ settings: TicketSettings; health: Health; board: Board; boardDeps: BoardDeps; jobserver: Jobserver; live: Live }>;

/** What the board is made with besides its settings and plugins: its load, the figures `/api/health` serves, what is set later, and the board once made. */
type Around = Readonly<{ load: BoardLoad; served: Served; live: Live; board: () => Board }>;

type Plugins = Awaited<ReturnType<typeof activateForBoard>>;

/**
 * The reliability watches read the figures `/api/health` serves, and their reader is pointed at the board only once the board is made, as the pool is made inside it.
 *
 * @param settings the board's settings
 * @param monitors what is already watching the process
 * @param monitors.load the board's own load
 * @param monitors.health what `/api/health` serves
 */
export async function makeInstance(settings: TicketSettings, { load, health }: Readonly<{ load: BoardLoad; health: Health }>): Promise<Instance> {
  const plugins = await activateForBoard(settings);
  const live: Live = { thread: null, stopHints: () => undefined, isStopping: false };
  const served = servedFigures();
  const { boardDeps, jobserver } = boardDepsOf(settings, plugins, { load, served, live, board: () => board });
  const board: Board = createBoard(boardDeps);
  flushAtExit(board.store, log);
  served.pointAt(board, health.view, Date.now() - process.uptime() * 1000);
  return { settings, health, board, boardDeps, jobserver, live };
}

/**
 * The reviewer's `load()` returns its refusal rather than throwing it, since the pool asks it why it cannot start here.
 *
 * @param settings the board's settings
 */
async function activateForBoard(settings: TicketSettings) {
  const reviewerHeads = new Map<string, string>();
  const reviewerSeen = new Map<string, number>();
  const active = await activeWithReviewing(settings, reviewerHeads, reviewerSeen);
  const source = active.tracker();
  const codeHost = active.codeHost();
  const publisher = active.publisher() ?? undefined;
  const reviewer = active.reviewer() ?? undefined;
  if (reviewer !== undefined && startsReviewers(settings)) await reviewer.load();
  return { active, source, codeHost, publisher, reviewer, reviewerHeads, reviewerSeen };
}

async function activeWithReviewing(settings: TicketSettings, heads: Map<string, string>, seen: Map<string, number>): Promise<Awaited<ReturnType<typeof activatePlugins>>> {
  const { reviewing, activated } = reviewingBeforeActivation({ session: settings.herdrSession, run: defaultHerdr, clones: settings.clones, instance: claimantOf(settings), heads, seen, tmpBase: privateBase() });
  const { stateDir, pick, clones } = settings;
  const deps = realPluginDeps({ env: process.env, stateDir, pick, clones, review: gateReviewJudge, reviewing, recordCalls: true });
  const active = await activatePlugins(settings.providers, defaultCatalog(), { deps });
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
function boardDepsOf(settings: TicketSettings, plugins: Plugins, around: Around): Readonly<{ boardDeps: BoardDeps; jobserver: Jobserver }> {
  const { source, codeHost, active } = plugins;
  const key = boardKey(boardKeyPath(settings.stateDir));
  const paths = boardPaths(settings.stateDir);
  const { jobserver, pressure } = guardedBy(settings, around);
  const boardDeps: BoardDeps = {
    settings, source, codeHost, key, ...paths, exposure: active.exposure(), queueChanged: () => around.live.thread?.queueChanged(), budget: () => jobserver.view(), pressure,
    poolDeps: poolDepsOf(plugins, { jobserver, around, choicePath: paths.choicePath, fleetCommand: settings.fleetCommand }),
  };
  return { boardDeps, jobserver };
}

function boardPaths(stateDir: string): Readonly<{ queuePath: string; choicePath: string }> {
  const dir = join(stateDir, "tickets");
  return { queuePath: join(dir, "queue.json"), choicePath: join(dir, "choice.json") };
}

function guardedBy(settings: TicketSettings, { load, board }: Around): Readonly<{ jobserver: Jobserver; pressure: () => PressureRead }> {
  const { jobserver, relief } = pressureGuardOf(settings.stateDir, board, {
    keys: () => ({ queue: board().store.get(), clones: Object.keys(settings.clones), plans: settings.planner !== null }), fleetCommand: () => settings.fleetCommand, load,
  });
  const pressure = (): PressureRead => pressureRead({ ...jobserver.hostView(), share: load.view().share, held: board().pool.heldForFit?.() ?? [], frozen: relief.frozen() });
  return { jobserver, pressure };
}

type PoolInputs = Readonly<{ jobserver: Jobserver; around: Around; choicePath: string; fleetCommand: readonly string[] }>;

function poolDepsOf({ publisher, reviewer, reviewerHeads, reviewerSeen }: Plugins, inputs: PoolInputs): PoolDepsRest {
  return {
    git: defaultGit, originRun: realOriginRun, fleetStatus: fleetStatusVia({ command: inputs.fleetCommand }),
    ...(publisher === undefined ? {} : { publisher }), ...(reviewer === undefined ? {} : { reviewer }), reviewerHeads, reviewerSeen,
    paperwork: paperworkViaCommand, ...hostSeams(),
    ...hostReadings(inputs),
  };
}

function hostSeams() {
  return {
    serveCheck: liveServeCheck, hostAlertReads: liveHostAlertReads(), claudeLoginReads: liveClaudeLoginReads(),
    privateTmpBase: privateBase(), legacyTmp: { root: LEGACY_TMP_ROOT }, runScopes: liveScopeSeams(), hostFileReadable, strayProcesses: liveProcessSeams(),
  };
}

function hostReadings({ jobserver, around, choicePath }: PoolInputs) {
  const hostView = (): HostView => jobserver.hostView();
  return {
    hostView, boardLoad: () => around.load.view(), autoUpdate: liveAutoUpdateSeams(), unitsDown: liveUnitsDownSeams(),
    load: () => heldLoad({ load: loadavg()[0]!, cores: availableParallelism() }, hostView().state),
    healthFigures: around.served.read, runChoice: (): RunChoice => savedChoice(choicePath),
  };
}

function savedChoice(choicePath: string): RunChoice {
  const { model, effort } = readChoice(choicePath);
  return { model, effort };
}
