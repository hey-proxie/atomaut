// @ts-check
import { runStatus } from "../board-view/pull-status-and-notes.ts";
import { settledByPulls } from "../board-view/pull-settled.ts";
import type { AfterMergeLine } from "../board-view/view-types-and-filters.ts";
import { afterMergeLines, hasNothingBeforeMerge } from "../brief-text/done-when.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import { replace, type Entry, type Queue } from "./queue-entries-and-outcomes.ts";
import type { AfterMergeDue } from "./queue-after-merge.types.ts";

/**
 * The finished runs whose After-merge lines the board lists and posts (A11-173), each with the lines: Completed, not declared partial, whose pull requests merged, whose
 * lines were not recorded yet, and whose ticket text has some. So are the runs that left nothing but those lines ({@link isLeftToAfterMerge}), which have no pull request to merge.
 * A run that ended on `done` with no pull request merged is not one: the worker verified every Done-when item. PURE.
 * @param queue the queue whose entries are checked
 */
export function afterMergeDue(queue: Queue): AfterMergeDue[] {
  return queue.entries
    .map((entry) => {
      const isUnlisted = entry.phase === "finished" && entry.partial === undefined && entry.afterMerge === undefined;
      const isDue = isUnlisted && (isMerged(entry) || isLeftToAfterMerge(entry));
      return { entry, lines: isDue ? afterMergeLines(entry.ticket.description) : [] };
    })
    .filter(({ lines }) => lines.length > 0);
}

/** Whether the run `entry` is Completed and its pull requests merged. PURE. */
const isMerged = (entry: Entry): boolean => runStatus(entry) === "completed" && settledByPulls(entry) === "completed";

/**
 * Whether all that is left of the ticket of `entry` is its After-merge lines, with no pull request whose merge would list them (HEY-385): the run ended `checked` with work left, it opened no pull request, the ticket's
 * Before merge part says `None`, and the tracker has not called the ticket off. A run the board handed back is left to the person. PURE.
 * @param entry the finished run
 */
export const isLeftToAfterMerge = (entry: Entry): boolean =>
  entry.outcome?.kind === "checked" && entry.outcome.finished === false && entry.handedBack === undefined && pullsOf(entry).length === 0
  && entry.trackerState !== "canceled" && entry.trackerState !== "duplicate" && hasNothingBeforeMerge(entry.ticket.description);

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
