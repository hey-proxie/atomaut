// @ts-check
import { availableParallelism, loadavg } from "node:os";

import { fillFiguresOf, runFiguresOf, sinceOrNull } from "../instance-health/health-figures.ts";
import type { HeldRun, PoolFigures, RunFigures } from "../instance-health/health-figures.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { startReadHold } from "../queue/waits/start-reads.ts";
import { nextStarts } from "../queue-store/queue/starts.ts";
import { repositoryHoldReason } from "../repo-holds/holds.ts";
import { reviewerRestartFigures } from "../reviewer-port/reviewer-restarts.ts";

/**
 * A pass ran to its end. A pass that gives up early is not a completed pass, so a long gap without one means a pass that hangs or gives up at every try.
 * @param context the pool's fill record and clock
 * @param context.fillState the record of the pool's fill passes
 * @param context.now the clock the pass's end is read from
 */
export function noteFillCompleted({ fillState, now }: Pick<PoolContext, "fillState" | "now">): void {
  fillState.completed(now());
}

/**
 * A pass gave up before its end, for `reason`.
 * @param context the pool's fill record and clock
 * @param context.fillState the record of the pool's fill passes
 * @param context.now the clock the give-up time is read from
 * @param reason why the pass gave up
 */
export function noteFillEarly({ fillState, now }: Pick<PoolContext, "fillState" | "now">, reason: string): void {
  fillState.gaveUp(reason, now());
}

/**
 * The pass is not starting anything on purpose, for `reason`, or is again (null). A hold keeps when it began while one reason follows another, so its age is the whole hold's.
 * A hold on purpose (an update draining, a failing preflight, the queue paused, the host loaded past its cores, the Claude allowance spent) is nothing a restart would mend, so no start is waited for.
 * @param context the pool's fill record and clock
 * @param context.fillState the record of the pool's fill passes
 * @param context.now the clock the hold's start is read from
 * @param reason why the pass holds, or null when it is starting again
 */
export function noteFillHolding({ fillState, now }: Pick<PoolContext, "fillState" | "now">, reason: string | null): void {
  fillState.holds(reason, now);
}

/**
 * The queued runs the latest pass held for what is known of their blockers or plan, and why.
 * @param context the pool's fill record
 * @param context.fillState the record of the pool's fill passes
 * @param held the queued runs the pass held, each with its reason
 */
export function noteFillHeld({ fillState }: Pick<PoolContext, "fillState">, held: readonly HeldRun[]): void {
  fillState.held(held);
}

/**
 * The queued runs whose blockers or plan are unread, or whose blockers are too old to start on at `now`, each with the reason its card shows; and the queued runs whose repository is held, each with the hold's sentence. A run held
 * for both says its unread reads first. PURE.
 * @param queue the board's queue, whose entries are read
 * @param now the time the blockers are judged at
 */
export function heldRuns(queue: Queue, now: number): HeldRun[] {
  return queue.entries.flatMap((entry) => {
    const reason = startReadHold(entry, { now }) ?? repositoryHoldReason(entry, queue);
    return reason === null ? [] : { key: entry.ticket.key, reason };
  });
}

/**
 * The instance is stopping: the pool starts nothing from now on.
 * @param context the pool's fill record
 * @param context.fillState the record of the pool's fill passes
 */
export function noteStopping({ fillState }: Pick<PoolContext, "fillState">): void {
  fillState.stop();
}

/**
 * A run was recorded as starting just now.
 * @param context the pool's fill record and clock
 * @param context.fillState the record of the pool's fill passes
 * @param context.now the clock the start is read from
 */
export function noteRunStarted({ fillState, now }: Pick<PoolContext, "fillState" | "now">): void {
  fillState.started(now());
}

/**
 * The figures the pool gives `/api/health`: the runs (the latest start, who could start, for how long and for how long in all since the last start, both counted here, the one place the count is taken, the free slots, and how long a hold has stood), the passes, and, where the pool has a reviewer, its starts and restarts of the last hour.
 * @param context the pool's store, dependencies, fill record, clock and reviewer memory
 */
export function poolFigures(context: Pick<PoolContext, "store" | "deps" | "fillState" | "now" | "reviewerOn" | "reviewerMemory">): PoolFigures {
  const now = context.now();
  const figures = notedRunFigures(context, now);
  const fill = context.fillState.read();
  const times = { holdingForMs: sinceOrNull(fill.holdingSince, now) ?? undefined, startableForMs: sinceOrNull(fill.startableSince, now) ?? undefined, idleHeldForMs: sinceOrNull(fill.idleHeldSince, now) ?? undefined, startableInAllMs: context.fillState.startableInAllMs(now) };
  const reviewers = context.reviewerOn ? { reviewers: reviewerRestartFigures(context.reviewerMemory.starts, now) } : {};
  return { runs: { ...figures, ...times }, fill: fillFiguresOf(fill, now), ...reviewers };
}

/**
 * The run figures of `context` at `now`, with the count of startable runs and of runs stood idle on noted in its fill log.
 * @param context the pool whose figures are read
 * @param now the time the figures are read at
 */
function notedRunFigures(context: Pick<PoolContext, "store" | "deps" | "fillState" | "now">, now: number): RunFigures {
  const startable = startableNow(context);
  const queue = context.store.get();
  context.fillState.startable(context.fillState.holdReason() === null ? startable : 0, now);
  const counted = runFiguresOf(queue, startable, { holding: context.fillState.holdReason(), lastStartAt: context.fillState.read().lastStartAt, now });
  const figures = { ...counted, queued: queue.entries.filter((entry) => entry.phase === "queued").length };
  context.fillState.idleHeld(idleOnHeldWork(queue, figures), now);
  return figures;
}

/**
 * How many queued runs of `queue` a board with the run `figures` stands idle on: all of them when a slot is free, none is startable, and it is neither paused nor holding on purpose, else none. PURE.
 * @param queue the board's queue
 * @param figures the run figures the board gives
 */
function idleOnHeldWork(queue: Queue, figures: RunFigures): number {
  const isOpen = !queue.paused && figures.holding === null;
  return isOpen && figures.freeSlots > 0 && figures.startable === 0 ? figures.queued ?? 0 : 0;
}

/**
 * The queued entries a pass would start now: the ones `nextStarts` lets start, whose blockers and plan paths are known and not too old, but for those the last pass found do not fit the host.
 * @param context the pool's store, dependencies and clock
 */
export function startableNow(context: Pick<PoolContext, "store" | "deps" | "now">): number {
  const { load, cores } = (context.deps.load ?? (() => ({ load: loadavg()[0], cores: availableParallelism() })))();
  return nextStarts(context.store.get(), { load, cores, now: context.now(), fits: (entry) => entry.fitWait === undefined }).length;
}
