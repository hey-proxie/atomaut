// @ts-check
/**
 * What `restart` does: a first review, or a re-review of a block or a request for a decision.
 *
 * A HEAD THE REVIEWER ASKS A DECISION ON IS REVIEWED AGAIN WITH `restart` (HEY-100): the old reviewer is retired and a re-review is started, which reads the ticket's Decisions. What the pool remembers of the head is kept, since its look is
 * what tells what changed.
 */
import type { ReviewBrief } from "../../../plugins/contracts/reviewer.types.ts";
import type { ReviewState } from "../../reviewer-port/reviewer-port.ts";
import { earlierBlock, reviewVerdict, standingBlock } from "../../reviewer-port/reviewer-port.ts";
import type { Ask, HandReview } from "../pool-review-by-hand.types.ts";
import { forgetPull } from "../pool-reviewers/release.ts";
import { requireStartable, reviewedWords } from "./head-gate.ts";
import { retireReviewer, startNow, stateAfterRetire } from "./retire-and-start.ts";

/** Whether a lost re-review, told `summoned`, answered a block among `reviews` of an earlier commit than `head`, which has no review of its own (HEY-250). PURE. */
export const doesAnswerEarlier = (summoned: ReviewBrief["rereview"], { reviews, head }: Pick<ReviewState, "reviews" | "head">): boolean => summoned !== undefined && earlierBlock(reviews, head) !== null;

/** Whether the reviewer's verdict on the head of `state` is `needs a decision`. */
export const doesAskDecision = (state: ReviewState): boolean => reviewVerdict(state.reviews, state.head) === "needs-decision";

/**
 * Retire the pull request's reviewer, forget it, and start another. A retire that is refused forgets nothing.
 *
 * @param ask the pool, reviewer and pull request
 * @param state what the code host says of it
 */
export async function restartReviewer(ask: Ask, state: ReviewState): Promise<HandReview> {
  await requireStartable(ask, state);
  await retireReviewer(ask, state.head);
  forgetPull(ask.ctx, ask.url);
  return startNow(ask, await stateAfterRetire(ask, state), "restart");
}

/**
 * Retire the reviewer of a head whose review is being answered, a request for a decision (HEY-100) or a block (HEY-141), and start a re-review of it. A head that moved or was ruled on during the retire is treated as what it has
 * become: a new head owes a first review, and a ruled one owes none.
 *
 * @param ask the pool, reviewer and pull request
 * @param state what the code host says of it
 */
export async function restartRereview(ask: Ask, state: ReviewState): Promise<HandReview> {
  const { ctx: context, url } = ask;
  await requireStartable(ask, state);
  await retireReviewer(ask, state.head);
  const now = await stateAfterRetire(ask, state);
  if (doesAskDecision(now)) return startNow(ask, now, "restart-decision");
  if (!doesAskDecision(state) && isStillBlocked(ask.summoned, state, now)) return startNow(ask, now, "restart-block");
  const reviewed = await reviewedWords(ask, now);
  if (reviewed !== null) return { said: `the reviewer was retired; ${reviewed}` };
  forgetPull(context, url);
  return startNow(ask, now, "restart");
}

/**
 * Whether the block a re-review answered still stands `now` the old reviewer is retired: one at the head, or, for a re-review told `summoned`, an earlier commit's among `reviews` at a `head` that has not moved since `before`. PURE.
 */
function isStillBlocked(summoned: ReviewBrief["rereview"], before: ReviewState, { reviews, head }: ReviewState): boolean {
  if (standingBlock(reviews, head) !== null) return true;
  return head === before.head && doesAnswerEarlier(summoned, { reviews, head });
}
