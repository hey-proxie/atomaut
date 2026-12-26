// @ts-check
/** The board thread keeps these figures, and the request thread only serves them. */

import { HOLD_MS } from "./blocking-ledger.ts";
import { totalOf } from "../outside-calls/call-outcomes.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { slotsHeld } from "../queue/queue-transitions.ts";
import type { FillState, FillFigures, RunFigures, PoolFigures, HealthFigures, MeasuredFigures, RunTiming, StartedClock } from "./health-figures.types.ts";
export type { HealthFigures } from "./health-figures.types.ts";
export { HOLD_MS } from "./blocking-ledger.ts";


/** A synchronous call that holds the loop this long, in ms, is a hold: the p99 the header warns at, so a hold is a call the warning would name. Defined beside the journal's line, which says every one (A11-282). */
/** How far back the hold count looks, in ms. */
export const HOLD_WINDOW_MS = 3_600_000;

export const newFillState = (): FillState => ({ completedAt: null, early: null, holding: null, holdingSince: null, startableSince: null, idleHeldSince: null, startableEndedMs: 0, lastStartAt: null, stopping: false, held: [] });

/**
 * The figures of what was measured, what the pool remembers and the queue, at `now`. PURE.
 * @param measured what the loop, the holds and the calls gave
 * @param pool what the pool remembers of its passes, and the queue's run figures
 * @param options when this instance started, and the time the figures are worked out at
 * @param options.startedAt when this instance started, in ms since the epoch
 * @param options.now the time the figures are worked out at, in ms since the epoch
 */
export function healthFigures(measured: MeasuredFigures, pool: PoolFigures, options: StartedClock): HealthFigures {
  const { startedAt, now } = options;
  const { loop, hour } = measured;
  return { at: now, uptimeMs: Math.max(0, now - startedAt), loop: { lastMinute: { p50Ms: loop.p50Ms, p99Ms: loop.p99Ms }, lastHour: { p50Ms: hour.p50Ms, p99Ms: hour.p99Ms } },
    syncHolds: { lastHour: measured.holds, holdMs: HOLD_MS }, calls: measured.calls, outsideCalls: totalOf(measured.calls), runs: pool.runs, fill: pool.fill,
    ...(pool.reviewers === undefined ? {} : { reviewers: pool.reviewers }) };
}

export const sinceOrNull = (at: number | undefined | null, now: number): number | null => (at === undefined || at === null ? null : Math.max(0, now - at));

/**
 * The run figures of a queue at `now`: the latest start any entry records (or `lastStartAt`, a start this instance made that the queue has since dropped, such as a run queued again), `startable` entries as many as the
 * pass would start (`startableNow`), the free slots, and the runs still starting. `holding` zeroes `startable`: a board that starts nothing on purpose has nothing a restart would start. PURE.
 * @param queue the queue whose run figures are worked out
 * @param startable the queued entries a pass would start now
 * @param options the holding, the last start and the time the figures are worked out at
 * @param options.holding why the board starts nothing on purpose, or null
 * @param options.lastStartAt when this instance last started a run, or null
 * @param options.now the time the figures are worked out at, in ms since the epoch
 */
export function runFiguresOf(queue: Queue, startable: number, options: RunTiming): RunFigures {
  // eslint-disable-next-line unicorn/prefer-default-parameters -- lastStartAt is null, not undefined, when no run has started, so a destructuring default would not apply
  const { holding, lastStartAt, now } = options;
  const started = queue.entries.map((entry) => entry.startedAt).filter((at): at is number => at !== undefined);
  const latest = Math.max(lastStartAt ?? -Infinity, ...started);
  const startingSince = queue.entries.filter((entry) => entry.phase === "starting" && entry.startedAt !== undefined).map((entry) => entry.startedAt as number);
  const starting = new Set(queue.entries.filter((entry) => entry.phase === "starting").map((entry) => entry.batch ?? entry.ticket.key)).size;
  return { sinceLastStartMs: Number.isFinite(latest) ? Math.max(0, now - latest) : null, startable: holding === null ? startable : 0, freeSlots: Math.max(0, queue.max - slotsHeld(queue)), starting,
    oldestStartingMs: startingSince.length === 0 ? null : Math.max(0, now - Math.min(...startingSince)), holding };
}

/**
 * The fill figures of the pool's memory at `now`. PURE.
 * @param state what the pool remembers of its fill passes
 * @param now the time the figures are worked out at, in ms since the epoch
 */
export function fillFiguresOf(state: FillState, now: number): FillFigures {
  return { sinceLastCompletedMs: sinceOrNull(state.completedAt, now), lastEarlyReturn: state.early === null ? null : { reason: state.early.reason, agoMs: Math.max(0, now - state.early.at) }, held: state.held };
}
