// @ts-check
/** The state a look is made on. */
import type { ReviewState } from "../../reviewer-port/reviewer-port.ts";
import { isReviewPostedAt } from "../../reviewer-port/reviewer-port.ts";
import type { ReviewedHead } from "../reviewer-start-attempts.types.ts";
import type { ReadForLookRequest } from "./look-read.types.ts";

/**
 * Whether a reviewer was started for the head of `state`, has stopped working, and `state` shows no review on the head.
 * @param on the reviewed head, in the pool
 * @param on.ctx the pool
 * @param on.reviewer the reviewer port
 * @param on.url the pull request's address
 * @param on.state the pull request's review state, as read
 */
const didEndWithoutReview = async ({ ctx: context, reviewer, url, state }: ReviewedHead): Promise<boolean> =>
  context.reviewerStarted.has(`${url}@${state.head}`) && await reviewer.settled({ pr: url, head: state.head }) !== "working" && !isReviewPostedAt(state.reviews, state.head);

/**
 * The state a look is made on: the one its caller read, else a read of the pull request. A reviewer that ended with no review on the pull request is about to have its verdict file posted again, so a state that shows no review is read afresh first (A11-356):
 * the code host may answer from a read made a few seconds ago, before the reviewer posted, and a verdict must not be posted twice.
 * @param on the pool, the reviewer port, the pull request's address, and the state the caller read, if any
 * @param on.ctx the pool
 * @param on.reviewer the reviewer port
 * @param on.url the pull request's address
 * @param on.given the state the caller read, if any
 */
export async function readForLook({ ctx: context, reviewer, url, given }: ReadForLookRequest): Promise<ReviewState | null> {

  const state = given ?? await context.codeHost.readReviewState(url);
  if (state === null || !await didEndWithoutReview({ ctx: context, reviewer, url, state })) return state;
  return (await context.codeHost.readReviewState(url, { fresh: true })) ?? state;
}
