// @ts-check
/** What a look settles of earlier reviews: carried approvals, refusals, blocks and the reviewers still to close. */
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { recordRefusedRereview } from "../../pool/standoff/pool-standoff.ts";
import { canBeAnswered, earlierBlock, isReviewPostedAt, reviewVerdict } from "../../reviewer-port/reviewer-port.ts";
import { carryEqualPatchApproval } from "../pool-equal-patch.ts";
import { repliesAfter } from "../rereview-starts/replies.ts";
import type { CarriedAndPosted } from "../reviewer-look.types.ts";
import type { ReviewedHead } from "../reviewer-start-attempts.types.ts";
import { rememberReviewers } from "../reviewer-start-attempts/memory-file.ts";
import { closeEndedReviewer } from "../unposted-verdicts/ended-pane.ts";
import { keepRefusedAsk } from "../unposted-verdicts/kept-ask.ts";
import { closeAnsweredReviewer } from "./answered-close.ts";

export async function closeOwedOf(on: ReviewedHead): Promise<void> {
  const { ctx: context, reviewer, url, state } = on;
  const key = `${url}@${state.head}`;
  await closeAnsweredReviewer(on);
  await recordRefusedRereview(context, reviewer, { url, state, seams: { repliesSince: (since) => repliesAfter({ ctx: context, url, key, since }), keepAsk: (text) => keepRefusedAsk(context, key, text), markRefusedOver: (commit) => keepRefusedOver(context, key, commit) } });
  await closeRefusedReviewer(on);
}

/**
 * The refusals bookkeeping a look of the head of `on` does before anything else: an equal-patch approval carried for the head stands as its verdict, and a
 * refusal of an earlier head, or of a head whose review is posted unless the reviewer may answer it, is over (HEY-152, HEY-241). An equal-patch approval (a rebase onto main after the pull request below merged) is posted for every rule below, so no reviewer starts and none is owed a verdict. A refusal of a head whose review the reviewer may answer counts, since a re-review may yet be asked for.
 */
export async function refusalsOf(on: ReviewedHead): Promise<CarriedAndPosted> {
  const { ctx: context, url, state } = on;
  const head = state.head;
  const carried = await carryEqualPatchApproval(context, url, { state, remember: () => rememberReviewers(context) });
  const posted = carried || isReviewPostedAt(state.reviews, head);
  const needsNoStart = posted && !canBeAnswered(reviewVerdict(state.reviews, head));
  if (didForgetRefusalsExcept(context, url, needsNoStart ? null : `${url}@${head}`)) rememberReviewers(context);
  return { carried, posted };
}

/** Closes the ended `reviewer` of the head of `state`, the pull request at `url`, once its refusal over an earlier block is recorded in the pool `context` (HEY-250): an idle pane holds host room, and no re-review starts while one is live. */
async function closeRefusedReviewer({ ctx: context, reviewer, url, state }: ReviewedHead): Promise<void> {
  const ref = { pr: url, head: state.head };
  const look = context.reviewerMemory.looks.get(`${url}@${state.head}`);
  if (look?.refusedOver === undefined || earlierBlock(state.reviews, state.head) === null) return;
  if (await reviewer.live(ref)) await closeEndedReviewer(context, reviewer, ref);
}

/** Keeps on the look of the head `key`, in the pool `context`, the `commit` of the block its verdict was refused over (HEY-250). */
function keepRefusedOver(context: PoolContext, key: string, commit: string): void {
  const look = context.reviewerMemory.looks.get(key);
  if (look === undefined) return;
  context.reviewerMemory.looks.set(key, { ...look, refusedOver: commit });
  rememberReviewers(context);
}

/** Forgets, in the pool `context`, the blocked reviews of `url` at every head but the one `kept` names (HEY-275): a new commit is reviewed afresh. */
export function forgetEarlierBlocks(context: PoolContext, url: string, kept: string): void {
  const earlier = [...context.reviewerReposts].filter(([key, { blocked }]) => blocked !== undefined && key !== kept && key.startsWith(`${url}@`));
  for (const [key] of earlier) context.reviewerReposts.delete(key);
  if (earlier.length > 0) rememberReviewers(context);
}

/**
 * Forgets the refusals of every head of `url` but the one under `kept` (`url@head`): a new head is a new review, and a head whose review is posted keeps none (`kept` null). Returns whether any went.
 * @param context the pool
 * @param url the pull request's address
 * @param kept the `url@head` whose refusals stay, or null for none
 */
function didForgetRefusalsExcept(context: PoolContext, url: string, kept: string | null): boolean {
  const { refusals } = context.reviewerMemory;
  const stale = refusals.keys().filter((key) => key.startsWith(`${url}@`) && key !== kept).toArray();
  for (const key of stale) refusals.delete(key);
  return stale.length > 0;
}
