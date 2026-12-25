/**
 * The pull requests held for paperwork now (HEY-393), read from the board's record of its reviewers, so that `check_in` and `pr` say the same of a hold.
 * It imports the record's reader alone: a board with no reviewer loads no gate.
 */
import { readReviewerMemory, reviewerMemoryPath, splitHeadKey } from "../reviewer-port/reviewer-memory-file.ts";

/** One hold: the pull request and the head held, each miss as it is worded, since when (ms), and the digest of the body they were read from. */
export type PaperworkHold = Readonly<{ url: string; head: string; misses: readonly string[]; since: number; body?: string }>;

/**
 * The holds recorded under `stateDir`, the newest of each pull request, oldest first; null when the record cannot be read.
 * @param stateDir the board's state directory
 */
export function paperworkHoldsNow(stateDir: string): readonly PaperworkHold[] | null {
  const { memory, unreadable } = readReviewerMemory(reviewerMemoryPath(stateDir));
  if (unreadable) return null;
  const holds = [...memory.reposts].flatMap(([key, { blocked }]): PaperworkHold[] => (blocked?.misses === undefined ? []
    : [{ ...splitHeadKey(key), misses: blocked.misses, since: blocked.at, ...(blocked.body === undefined ? {} : { body: blocked.body }) }]));
  const newest = new Map(holds.toSorted((one, two) => one.since - two.since).map((hold) => [hold.url, hold]));
  return [...newest.values()].toSorted((one, two) => one.since - two.since);
}
