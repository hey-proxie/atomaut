// @ts-check

import { isBlockersStale, isPathsUnread } from "./start-reads.ts";
import type { Entry, Queue } from "./queue-entries-and-outcomes.ts";
import type { BlockersFailure } from "./queue-start-reads.types.ts";

/**
 * Record why the tracker could not say which tickets block each of `keys`, and when the board asks again. The blockers a run already has are kept: the run is held by them only once they are too old to start on.
 * @param queue the board's queue of runs
 * @param keys the tickets whose blockers the tracker could not read
 * @param failure why the read failed, and the time the board asks the tracker again
 * @param failure.error why the read failed
 * @param failure.retryAt the time the board asks the tracker again
 */
export function recordBlockersFailure(queue: Queue, keys: readonly string[], { error, retryAt }: BlockersFailure): Queue {
  return { ...queue, entries: queue.entries.map((entry) => (entry.phase === "queued" && keys.includes(entry.ticket.key) ? { ...entry, blockersFailure: { error, retryAt } } : entry)) };
}

/**
 * The keys of queued runs whose blockers are to be read now: never read, or too old to start on, and not waiting out the retry after a failed read. PURE.
 * @param queue the board's queue of runs
 * @param now the time the pass runs at
 */
export const dueBlockerKeys = (queue: Queue, now: number): string[] =>
  queue.entries.filter((entry) => entry.phase === "queued" && (entry.blockers === undefined || isBlockersStale(entry, now)) && (entry.blockersFailure?.retryAt ?? 0) <= now).map((entry) => entry.ticket.key);

/**
 * The queued runs whose plan paths are to be read now: never read, and not waiting out the retry after a failed read. PURE.
 * @param queue the board's queue of runs
 * @param now the time the pass runs at
 */
export const duePaths = (queue: Queue, now: number): Entry[] => queue.entries.filter((entry) => isPathsUnread(entry) && (entry.pathsRetryAt ?? 0) <= now);
