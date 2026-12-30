/**
 * What the look at a followed pull request says of its paperwork hold (HEY-393). No run holds such a pull request, so no worker is told of the hold: a person is, once it is {@link FOLLOWED_HOLD_MS} old.
 */
import type { FollowedProblem } from "../followed-pulls/store.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { rememberReviewers } from "../pool-reviewers/reviewer-start-attempts/memory-file.ts";
import type { Hold, HoldReading } from "./followed-hold.types.ts";
import { isHeld } from "./holds.ts";
import { missList, piecesWords } from "./list.ts";

/** How long a followed pull request is held for paperwork before a person is told: 5 minutes, time to mend what `pr:open` or the person's own session is about to. */
export const FOLLOWED_HOLD_MS = 5 * 60_000;

const HOLD_ACT = "add what the list names; the review starts by itself after the edit, or after the push for a missing file";

/**
 * The paperwork hold of `url` at `head` on `context`, or null.
 * @param context the board's pool context
 * @param url the pull request's address
 * @param head the head commit held
 */
export function holdAt(context: PoolContext, url: string, head: string): Hold | null {
  const blocked = context.reviewerReposts.get(`${url}@${head}`)?.blocked;
  return blocked?.misses === undefined ? null : { misses: blocked.misses, since: blocked.at };
}

/**
 * Drops on `context` the paperwork holds of `url` at every head but `head`: a new commit is checked afresh.
 * @param context the board's pool context
 * @param url the pull request's address
 * @param head the head commit kept
 */
export function forgetEarlierHolds(context: PoolContext, url: string, head: string): void {
  const earlier = [...context.reviewerReposts].filter(([key, repost]) => isHeld(repost) && key.startsWith(`${url}@`) && key !== `${url}@${head}`);
  for (const [key] of earlier) context.reviewerReposts.delete(key);
  if (earlier.length > 0) rememberReviewers(context);
}

/**
 * The one line a hold is in `follow_pr`'s list. PURE.
 * @param hold what holds one head back
 * @param hold.misses each miss
 */
export const holdLine = ({ misses }: Hold): string => `held for paperwork: ${piecesWords(misses.length)} missing`;

/**
 * The problem a `hold` of `url` makes once it is old enough at `now`, with the `others` beside it, or null while it is young. PURE.
 * @param url the pull request's address
 * @param read the hold at the head, what else waits on a person, and the time
 * @param read.hold the hold at the head
 * @param read.others what else waits on a person
 * @param read.now the time, in ms
 */
export function holdProblem(url: string, { hold, others, now }: HoldReading): FollowedProblem | null {
  if (now - hold.since < FOLLOWED_HOLD_MS) return null;
  const said = `gets no reviewer until its paperwork is complete. ${missList(url, hold.misses)}`;
  if (others.causes === null) return { words: said, since: hold.since, act: HOLD_ACT };
  return { words: `${others.causes}; ${said}`, since: hold.since, act: `${HOLD_ACT}; and for the rest: ${others.act}` };
}
