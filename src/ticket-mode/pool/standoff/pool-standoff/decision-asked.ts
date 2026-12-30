// @ts-check
/**
 * The reviewer's verdict that asks a person to decide of a pull request at its head (HEY-82).
 */

import type { Question } from "../../../decisions/answered-question.types.ts";
import { startOfLook } from "../../../reviewer-port/reviewer-memory-file.ts";
import type { Look } from "../../../reviewer-port/reviewer-memory-file.types.ts";
import type { ReviewState } from "../../../reviewer-port/reviewer-port.ts";
import { decisionVerdict, isReviewPostedSince, reviewVerdict } from "../../../reviewer-port/reviewer-port.ts";
import type { PoolContext } from "../../pool-context.types.ts";

/**
 * The verdict that asks a person to decide of the pull request at `url` and the head of `state` (HEY-82), as the pool `context` knows it, or null: the reviewer's `needs a decision` review posted there, or the one the door would not post (a second review at an equal patch), as
 * the head's look kept it. An approval of the head ends the question.
 */
export function decisionAskedOf(context: PoolContext, url: string, state: ReviewState): Question | null {
  const { head, reviews } = state;
  const posted = decisionVerdict(reviews, head);
  if (posted?.body !== undefined) return { text: posted.body, at: posted.at };
  return reviewVerdict(reviews, head) === "convinced" ? null : keptQuestionOf(context.reviewerMemory.looks.get(`${url}@${head}`), reviews, head);
}

/** The question the `look` of `head` keeps for a verdict the door would not post: the ask itself, or one a person's answer summoned a start over, with none of the `reviews` posted at the head since (HEY-466). */
function keptQuestionOf(look: Look | undefined, reviews: ReviewState["reviews"], head: string): Question | null {
  if (look?.asked !== undefined) return { text: look.asked, at: look.askedAt ?? look.at };
  const answered = look?.answeredAsk;
  return look === undefined || answered === undefined || isReviewPostedSince(reviews, head, startOfLook(look)) ? null : answered;
}
