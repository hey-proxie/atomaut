// @ts-check
import type { QueueHead } from "../../board-view/queue-head.types.ts";
import { type Queue, replace } from "../queue-entries-and-outcomes.ts";

/**
 * Record what the board did about the merge queue's removals of a finished run's pull requests (`heads`, by URL, the whole record as the entry should hold it): written when no round is queued for it, and before the round that is, while the run is still
 * finished. Kept with the run through a review round (`carriedFields`), so the removal a round answers is not answered again by the watch that finds the round's push has not landed yet. PURE.
 * @param queue the queue the run is in
 * @param key the ticket key of the run
 * @param heads the removals the board recorded, by pull request URL
 */
export function recordQueueHeads(queue: Queue, key: string, heads: Readonly<Record<string, QueueHead>>): Queue {
  return replace(queue, key, (entry) => (entry.phase === "finished" ? { ...entry, queueHeads: heads } : entry));
}

/**
 * Keep what a watch pass did about the merge queue's removals (`made`, by URL) on the run `key` of `queue`, a run that was handed a round while the pass read (HEY-194). Merged into the record the entry holds, so a record the round or another writer set meanwhile
 * stays. Written to a finished run and to a review round, which carries `queueHeads` (`carriedFields`); any other entry, such as a fresh retry that starts over, is left as it is. PURE.
 */
export function keepQueueHeads(queue: Queue, key: string, made: Readonly<Record<string, QueueHead>>): Queue {
  return replace(queue, key, (entry) => (entry.phase === "finished" || entry.review !== undefined ? { ...entry, queueHeads: { ...entry.queueHeads, ...made } } : entry));
}
