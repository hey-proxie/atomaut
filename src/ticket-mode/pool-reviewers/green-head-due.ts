/**
 * Which heads the pass of green heads looks at (A11-306), apart from that pass so `pool-reviewers.ts` stays within its length.
 *
 * @module
 */
import { isReviewHeld } from "../merge-holds/on-purpose.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { ReviewState } from "../reviewer-port/reviewer-port.ts";
import { isReviewPostedAt } from "../reviewer-port/reviewer-port.ts";
import { isWaitingOnlyForReview } from "./pool-approval-coverage/waiting-for-review.ts";

/**
 * Whether the head of `state`, the pull request at `url` on `ctx`, is one to look at: owed a re-review that found no room, or green with no review posted, no reviewer started, no start refused and no approval carried.
 * @param context The pool context.
 */
export async function isGreenHeadDue(context: PoolContext, url: string, state: ReviewState): Promise<boolean> {
  if (isReviewHeld(context, url)) return false;
  const key = `${url}@${state.head}`;
  const isOpen = !isReviewPostedAt(state.reviews, state.head) && !context.reviewerStarted.has(key) && !context.refusedHeads.has(key) && !context.reviewerMemory.carried.has(key);
  return context.fit.owed.has(key) || (isOpen && (state.settled || await isWaitingOnlyForReview(context, url, state)));
}
