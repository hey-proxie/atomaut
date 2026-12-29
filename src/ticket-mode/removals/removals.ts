// @ts-check
/**
 * The tickets a person took off the board (HEY-574), kept on the queue so they survive a restart and the run log's cut. A person's Remove records one, a person's Queue of the ticket clears it, and the operator run offers no ticket
 * that has one. The board's own drops of a run record nothing ({@link settleRemovals}).
 */
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { leftToAPersonBy, logOf } from "../queue/run-log.ts";
import type { Removal, Removals } from "./removals.types.ts";

/** Who a removal is recorded as when the request names nobody, as neither the page nor the MCP server knows who is asking. */
export const UNNAMED_REMOVER = "a person";

/**
 * `queue` with `removal` of ticket `key` recorded. PURE.
 * @param queue the queue the run was taken off
 * @param key the ticket's key
 * @param removal when, and by whom
 */
export const recordRemoval = (queue: Queue, key: string, removal: Removal): Queue => ({ ...queue, removals: { ...removalsOf(queue), [key]: removal } });

/**
 * The removals that hold on `queue`. A queue that has never recorded or cleared one is from before the record, so they are read from the run log: each ticket with no run on the queue whose log ends in a removal. PURE.
 * @param queue the queue the removals are read from
 */
export function removalsOf(queue: Queue): Removals {
  if (queue.removals !== undefined) return queue.removals;
  const onQueue = new Set(queue.entries.map(({ ticket }) => ticket.key));
  const taken = Object.keys(queue.runLog ?? {}).filter((key) => !onQueue.has(key) && leftToAPersonBy(queue, key) === "removed");
  return Object.fromEntries(taken.map((key) => [key, { at: removedAt(queue, key), who: UNNAMED_REMOVER }]));
}

/** When the log of `key` in `queue`, which ends in a removal, says it was removed. PURE. */
const removedAt = (queue: Queue, key: string): number => logOf(queue, key).findLast(({ kind }) => kind === "removed")?.at ?? 0;

/**
 * `queue` with no removal of any of `keys`. It always sets the record, so the run log is not read for removals again. PURE.
 * @param queue the queue the tickets were queued on
 * @param keys the tickets a person queued
 */
export const clearRemovals = (queue: Queue, keys: readonly string[]): Queue => ({ ...queue, removals: Object.fromEntries(Object.entries(removalsOf(queue)).filter(([key]) => !keys.includes(key))) });

/**
 * `queue` with the record written out, for the board to call before it takes a run off by itself: the run log says `removed` for that too, so once the record is there the log is not read for it. PURE.
 * @param queue the queue the board is about to take a run off
 */
export const settleRemovals = (queue: Queue): Queue => clearRemovals(queue, []);
