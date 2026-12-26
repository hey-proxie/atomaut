/**
 * The pull requests held for paperwork now (HEY-393), read from the board's record of its reviewers, so that `check_in` and `pr` say the same of a hold.
 * It imports the record's reader alone: a board with no reviewer loads no gate.
 */
import { readReviewerMemory, reviewerMemoryPath, splitHeadKey } from "../reviewer-port/reviewer-memory-file.ts";
import type { PaperworkHold } from "./held-now.types.ts";

/**
 * The holds recorded under `stateDirectory`, the newest of each pull request, oldest first; null when the record cannot be read.
 * @param stateDirectory the board's state directory
 */
export function paperworkHoldsNow(stateDirectory: string): readonly PaperworkHold[] | null {
  const { memory, unreadable } = readReviewerMemory(reviewerMemoryPath(stateDirectory));
  if (unreadable) return null;
  const holds = memory.reposts.entries().flatMap(([key, { blocked }]): PaperworkHold[] => (blocked?.misses === undefined ? []
    : [{ ...splitHeadKey(key), misses: blocked.misses, since: blocked.at, ...(blocked.body === undefined ? {} : { body: blocked.body }) }])).toArray();
  const newest = new Map(holds.toSorted((one, two) => one.since - two.since).map((hold) => [hold.url, hold]));
  return newest.values().toArray().toSorted((one, two) => one.since - two.since);
}
