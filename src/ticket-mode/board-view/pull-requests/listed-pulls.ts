// @ts-check
import { openPulls } from "../view-types-and-filters.ts";
import type { ListedPullsEntry, UrlHolder } from "./listed-pulls.types.ts";

/**
 * The run's open pull requests that its outcome or its approval names, without the ones it opened itself: what a person approved, and so what a review run may mark ready, and what a run lost in a restart had on record. PURE.
 * @param entry the run's record: its outcome, its review pull requests and their states
 */
export function listedOpenPulls<T extends UrlHolder>(entry: ListedPullsEntry<T>): T[] {
  return openPulls({ outcome: entry.outcome, review: entry.review, pullStates: entry.pullStates });
}
