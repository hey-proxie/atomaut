// @ts-check
/**
 * Which of a run's pull requests the board knows merged, or still open (HEY-188). PURE, and in a module of its own so the hold rules (`holds.ts`) read it without loading the pool.
 */
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { logOf } from "../queue/run-log.ts";

/**
 * The address of one of the run's pull requests that the board knows merged, or undefined: a `merged` event in the run's log, or a pull request of the run (`pullsOf`) whose `pullStates` say merged. PURE.
 * @param queue the queue holding the run's log
 * @param entry the run
 */
export function mergedPullOf(queue: Queue, entry: Entry): string | undefined {
  const logged = logOf(queue, entry.ticket.key).find((event) => event.kind === "merged");
  if (logged?.kind === "merged") return logged.url;
  return pullsOf(entry).find(({ url }) => entry.pullStates?.[url] === "merged")?.url;
}

/**
 * The run's pull request that is not merged or closed, or undefined: the one a merge queue refusal is about. PURE.
 * @param entry the run
 */
export const openPullOf = (entry: Entry): string | undefined => pullsOf(entry).find(({ url }) => entry.pullStates?.[url] !== "merged" && entry.pullStates?.[url] !== "closed")?.url;
