// @ts-check
/**
 * module: a finding the board queued by itself never starts before a waiting ticket that has a priority (HEY-324) -- PURE
 *
 * It applies to a run's first start only, while its ticket has no priority: a priority somebody set is their choice, and a round or a step is work already begun.
 */
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { runOf } from "../queue/queue-transitions.ts";
import { logOf } from "../queue/run-log.ts";
import { priorityRank, startKindOf } from "../start-order/order.ts";

const NO_PRIORITY = priorityRank(0);

/**
 * Whether the ticket of `entry` has a priority set.
 * @param entry a queued run
 */
export const hasPriority = (entry: Entry): boolean => priorityRank(entry.ticket.priority) !== NO_PRIORITY;

/**
 * Whether the run of `entry` is one: a batch only when all its queued members are.
 * @param entry a queued run
 * @param queue the queue, whose run log says who queued it
 */
export const isSelfQueuedFinding = (entry: Entry, queue: Queue): boolean =>
  queue.entries.filter((each) => each.phase === "queued" && runOf(each) === runOf(entry)).every((each) => isFindingEntry(each, queue));

/**
 * `ordered`, the queued runs in start order, with every finding the board queued moved behind the last run whose ticket has a priority. The others keep their places.
 * @param ordered the runs in start order
 * @param queue what holds their run log
 */
export function afterPriority(ordered: readonly Entry[], queue: Queue): Entry[] {
  const last = ordered.findLastIndex(hasPriority);
  const before = ordered.slice(0, last + 1);
  const moved = before.filter((entry) => isSelfQueuedFinding(entry, queue));
  return [...before.filter((entry) => !moved.includes(entry)), ...moved, ...ordered.slice(last + 1)];
}

/** Whether `entry` alone is a finding the board queued, as the run log of `queue` says, waiting for its first start with no priority. */
function isFindingEntry(entry: Entry, queue: Queue): boolean {
  if (hasPriority(entry) || startKindOf(entry) !== "first") return false;
  const queued = logOf(queue, entry.ticket.key).findLast(({ kind }) => kind === "queued");
  return queued?.kind === "queued" && queued.by === "board" && queued.finding === true && queued.taken !== true;
}
