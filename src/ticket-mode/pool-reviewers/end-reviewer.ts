/**
 * The port's `close` and `retire`, each followed by the end of what the review started (HEY-559, `run-scope/end-reviewer-scopes.ts`): closing a pane leaves what was detached from it. A `busy` answer or a refusal
 * ends nothing. Every `close` and `retire` of the pool goes through here.
 *
 * @module
 */
import type { CloseAnswer, RetireAnswer, ReviewerRef } from "../../plugins/contracts/reviewer.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { ReviewerPort } from "../reviewer-port/reviewer-port.ts";
import { endReviewerScopes } from "../run-scope/end-reviewer-scopes.ts";
import { runUnitName } from "../run-scope/scope.ts";
import type { Retired, Review } from "./end-reviewer.types.ts";

/**
 * `reviewer.close(ref)`, and once the pane is closed or gone, the end of its scopes.
 * @param context the pool
 * @param reviewer the reviewer port
 * @param ref the reviewer's pull request and head
 */
export async function closeReviewer(context: PoolContext, reviewer: ReviewerPort, ref: ReviewerRef): Promise<CloseAnswer> {
  const units = reviewerUnits(context, { reviewer, pr: ref.pr, head: ref.head });
  const answer = await reviewer.close(ref);
  if (!("refusal" in answer) && answer.state !== "busy") await endReviewerScopes(context, units);
  return answer;
}

/**
 * `reviewer.retire(pr)`, and once it is retired, the end of its scopes.
 * @param context the pool
 * @param reviewer the reviewer port
 * @param retired the pull request, and how the retire is asked
 * @param retired.pr the pull request
 * @param retired.how how the retire is asked
 */
export async function retireReviewerAndScopes(context: PoolContext, reviewer: ReviewerPort, { pr, how }: Retired): Promise<RetireAnswer> {
  const units = reviewerUnits(context, { reviewer, pr });
  const answer = await reviewer.retire(pr, ...(how === undefined ? [] : [how]));
  if (!("refusal" in answer)) await endReviewerScopes(context, units);
  return answer;
}

/**
 * The units of the reviewers of `pr` at `head`, or at any head the pool remembers of it when `head` is undefined: the seats started for those heads, the seat each look kept, and the port's own word.
 * READ BEFORE A CLOSE OR A RETIRE, since a retire forgets the seat.
 * @param context the pool
 * @param review the pull request's reviewer
 * @param review.reviewer the reviewer port
 * @param review.pr the pull request
 * @param review.head the head, or undefined for every head remembered of it
 */
export function reviewerUnits(context: PoolContext, { reviewer, pr, head }: Review): ReadonlySet<string> {
  const { looks, heads } = context.reviewerMemory;
  const remembered = [...context.reviewerStarted, ...context.reviewerRereviewed, ...looks.keys()].filter((key) => key.startsWith(`${pr}@`));
  const keys = new Set(head === undefined ? remembered : [`${pr}@${head}`]);
  const commits = new Set(head === undefined ? [...keys].map((key) => key.slice(pr.length + 1)) : [head]);
  const seated = [...heads].flatMap(([label, held]) => (commits.has(held) ? [label] : []));
  const looked = [...keys].map((key) => looks.get(key)?.seat);
  const labels = [...seated, ...looked, reviewer.seatLabelOf?.(pr)].flatMap((label) => (typeof label === "string" ? [label] : []));
  return new Set(labels.map(runUnitName));
}
