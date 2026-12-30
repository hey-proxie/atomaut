// @ts-check
/** A re-review that waits for nothing new: asked for by hand, or taken by a restart. */
import type { ReviewBrief } from "../../../plugins/contracts/reviewer.types.ts";
import { heldBy } from "../../pool/standoff/pool-standoff/rereview-record.ts";
import { answerableReview, standingBlock } from "../../reviewer-port/reviewer-port.ts";
import { bodyChangeSince, editedSince, personAnsweredSince } from "../rereview-starts/answers-since.ts";
import { repliesToQuote } from "../rereview-starts/replies.ts";
import { startBriefedRereview, startRereview } from "../rereview-starts/rereview-start.ts";
import { briefOf } from "../reviewer-start-attempts.ts";
import type { ReviewedHead, StartAnswer } from "../reviewer-start-attempts.types.ts";

/**
 * The re-review of a head with a review to answer, started because a person asked for it by hand (HEY-100, a request for a decision) or because a restart took its re-reviewer's pane (HEY-141, a block too): it waits for nothing new, and counts
 * no round. It quotes what has answered the review since it was posted, and goes on without the replies when they cannot be read, since the reviewer reads the pull request itself. THROWS for a head with no review to answer.
 * It is told every changed line of the body (HEY-363): the sweep's selection of them would hand an asked-for re-review nothing while the run's round is queued.
 *
 * @param on the pool, its reviewer with none left on the pull request, and the pull request's address and state
 */
export async function rereviewOnAsk(on: ReviewedHead): Promise<StartAnswer> {
  const { ctx: context, url, state } = on;
  const { head } = state;
  const answered = answerableReview(state.reviews, head);
  if (answered === null) throw new Error(`${url} at ${head.slice(0, 8)} has no review to answer, so there is nothing to re-review`);
  const block = standingBlock(state.reviews, head);
  const look = context.reviewerMemory.looks.get(`${url}@${head}`);
  const held = heldBy(context, url);
  const answeredBy = { ...personAnsweredSince(on, held, { answered, look, block, sessionSince: answered.at }), ...editedSince(on, held, { answered, look }), changed: bodyChangeSince(look, state) };
  const replies = await repliesToQuote(on, answered.at) ?? [];
  return startRereview({ ...on, replaces: true }, { ...answeredBy, replies, askedDecision: block === null });
}

/**
 * The re-review a restart took (HEY-141), started again with what its brief was told had answered the review (`answered`, kept on the head's look).
 *
 * @param on the pool `context`, its `reviewer`, and the pull request's `url` and `state`
 * @param answered what had answered the review
 */
export async function rereviewAgain(on: ReviewedHead, answered: NonNullable<ReviewBrief["rereview"]>): Promise<StartAnswer> {
  const { ctx: context, url, state } = on;
  return startBriefedRereview({ ...on, replaces: true, standsIn: true }, { ...(await briefOf(context, url, state)), rereview: answered });
}
