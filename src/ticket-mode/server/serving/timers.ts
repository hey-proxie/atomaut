// @ts-check
/**
 * The instance's timers: the pool's tick, the tracker refresh and the schedule of the sweeps.
 */
import { ciDaysPath } from "../../ci-spend/ledger.ts";
import { ciLedgerSweep } from "../../ci-spend/ledger-sweep.ts";
import { CLONE_INSTALL_MS, cloneInstallSweep } from "../../clone-install/sweep.ts";
import { REVIEW_LOOK_MS } from "../../held-pulls/review-look.ts";
import { operatorOf } from "../../operator/sweep.ts";
import { historySweep } from "../../queue-store/history.ts";
import type { IsStopping, ScheduledRun } from "../../server.types.ts";
import type { WaitSweep } from "../../unrouted-waits/sweep.types.ts";
import type { BoardDependencies } from "../board-types.types.ts";
import type { createBoard } from "../create-board.ts";
import { REVIEW_START_MS, STALL_LOOK_MS, startFeedbackSweeps,TRACKER_MS } from "../feedback-sweeps.ts";
import { idleFillOf } from "./idle-fill.ts";
import { dependencyUpdatesOf, idleBlockersOf, retroOf, unroutedWaitsOf } from "./queue-sweeps.ts";
import { triageOf } from "./triage.ts";

const TICK_MS = 30_000;

export function startTimers(board: ReturnType<typeof createBoard>, dependencies: BoardDependencies, isStopping: IsStopping): void {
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
  const named = new Map([[REVIEW_START_MS, "REVIEW_START_MS"], [STALL_LOOK_MS, "STALL_LOOK_MS"], [CLONE_INSTALL_MS, "CLONE_INSTALL_MS"], [REVIEW_LOOK_MS, "REVIEW_LOOK_MS"]]);
  return named.get(ms) ?? "FEEDBACK_MS";
}

function ticketSweeps(board: ReturnType<typeof createBoard>, dependencies: BoardDependencies, unroutedWaits: WaitSweep) {
  return {
    dependencyUpdates: dependencyUpdatesOf(board, dependencies, unroutedWaits), unroutedWaits: unroutedWaits.sweep, idleBlockers: idleBlockersOf(board, dependencies),
    idleFill: idleFillOf(board, dependencies), retro: retroOf(board, dependencies), operator: operatorOf(board.store.get, dependencies),
    triage: triageOf(board, dependencies),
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
