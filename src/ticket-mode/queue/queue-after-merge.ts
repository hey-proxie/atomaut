// @ts-check
import { runStatus } from "../board-view/pull-status-and-notes.ts";
import { settledByPulls } from "../board-view/pull-settled.ts";
import type { AfterMergeLine } from "../board-view/view-types-and-filters.ts";
import { afterMergeLines } from "../brief-text/done-when.ts";
import { replace, type Entry, type Queue } from "./queue-entries-and-outcomes.ts";
import type { AfterMergeDue } from "./queue-after-merge.types.ts";

/**
 * The finished runs whose After-merge lines the board lists and posts (A11-173), each with the lines: Completed, not declared partial, whose pull requests merged, whose
 * lines were not recorded yet, and whose ticket text has some. A run that ended on `done` with no pull request merged is not one: the worker verified every Done-when item. PURE.
 * @param queue the queue whose entries are checked
 */
export function afterMergeDue(queue: Queue): AfterMergeDue[] {
  return queue.entries
    .map((entry) => {
      const isMerged = entry.phase === "finished" && entry.partial === undefined && entry.afterMerge === undefined && runStatus(entry) === "completed" && settledByPulls(entry) === "completed";
      return { entry, lines: isMerged ? afterMergeLines(entry.ticket.description) : [] };
    })
    .filter(({ lines }) => lines.length > 0);
}

/**
 * Record the After-merge lines the board listed for `key`'s run (A11-173): once recorded they are not posted again, and the board's list shows them until the run leaves.
 * @param queue the queue holding the run
 * @param key the key of the run whose lines are recorded
 * @param afterMerge the After-merge lines the board listed for the run
 */
export const recordAfterMerge = (queue: Queue, key: string, afterMerge: readonly AfterMergeLine[]): Queue => replace(queue, key, (entry) => ({ ...entry, afterMerge }));

/**
 * The runs whose listed After-merge lines are not posted as a comment on their ticket yet (A11-173). PURE.
 * @param queue the queue whose entries are checked
 */
export const afterMergeUnposted = (queue: Queue): Entry[] => queue.entries.filter((entry) => entry.phase === "finished" && entry.afterMerge !== undefined && entry.afterMergePosted !== true);

/**
 * Mark `key`'s After-merge comment posted, or about to be: a sweep that finds it marked leaves it, so it is never posted twice at once.
 * @param queue the queue holding the run
 * @param key the key of the run whose comment is marked
 */
export const markAfterMergePosted = (queue: Queue, key: string): Queue => replace(queue, key, (entry) => ({ ...entry, afterMergePosted: true }));

/**
 * Mark `key`'s After-merge comment not posted, once the post failed, so the next sweep tries it again.
 * @param queue the queue holding the run
 * @param key the key of the run whose comment is unmarked
 */
export const markAfterMergeUnposted = (queue: Queue, key: string): Queue => replace(queue, key, ({ afterMergePosted: _failed, ...entry }) => entry);
