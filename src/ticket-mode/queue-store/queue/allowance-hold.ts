// @ts-check
/** module: the hold on every start while the Claude allowance is spent (A11-434). PURE */
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import type { Queue } from "../../queue/queue-entries-and-outcomes.ts";
import type { SpentAllowance } from "../queue.types.ts";

/**
 * How long after the reset a message names the board still treats the allowance as spent: the reset is named to the minute, and a run started or told to carry on a moment early is refused
 * again with the same words, which then name the next day's reset (A11-434).
 */
export const ALLOWANCE_GRACE_MS = 2 * 60_000;

/** Whether the allowance is still spent at `now` on a hold that names the reset `until`: until {@link ALLOWANCE_GRACE_MS} after it. PURE. */
export const isStillSpent = (until: number, now: number): boolean => now < until + ALLOWANCE_GRACE_MS;

/**
 * Whether the spent Claude allowance holds starts at `now` (A11-434): the board saw a run refused with a reset still ahead. Without `now` it holds nothing, as a caller with no clock judges
 * nothing by time. PURE.
 * @param queue the board's queue of runs
 * @param now the pool's clock, when it gives one
 */
export const isAllowanceHolding = (queue: Queue, now?: number): boolean => now !== undefined && queue.allowance !== undefined && isStillSpent(queue.allowance.until, now);

/**
 * The queue with no hold on starts: a run held on the allowance answered again, so the allowance is back before its reset (credits, or an early reset). PURE.
 * @param queue the board's queue of runs
 */
export const releaseStarts = (queue: Queue): Queue => {
  if (queue.allowance === undefined) return queue;
  return withoutKeys(queue, "allowance");
};

/**
 * The queue with the allowance seen spent until `spent.until`, unless it already holds starts as long or longer: one run's earlier reset never shortens another's. PURE.
 * @param queue the board's queue of runs
 * @param spent the allowance's message text and the time it is spent until
 */
export const holdStarts = (queue: Queue, spent: SpentAllowance): Queue =>
  queue.allowance !== undefined && queue.allowance.until >= spent.until ? queue : { ...queue, allowance: { text: spent.text, until: spent.until } };
