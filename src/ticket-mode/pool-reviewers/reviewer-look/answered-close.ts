// @ts-check
/** Closes the reviewer of a head once its verdict is posted. */
import type { ReviewerRef } from "../../../plugins/contracts/reviewer.types.ts";
import type { Verdict } from "../../../review/review-verdict.types.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log } from "../../pool/pool-state.ts";
import type { ReviewerPort } from "../../reviewer-port/reviewer-port.ts";
import { canBeAnswered, isReviewPostedSince, newestReviewOn, reviewVerdict, startOfLook } from "../../reviewer-port/reviewer-port.ts";
import { closeReviewer } from "../end-reviewer.ts";
import { unpostedRereviewOf } from "../pool-rereview-unposted.ts";
import { recordReviewBeside } from "../review-token-record.ts";
import type { ReviewedHead } from "../reviewer-start-attempts.types.ts";
import { isAwaitingAnswer } from "../unposted-verdicts/kept-ask.ts";

/**
 * Once its verdict is posted, the reviewer for this head closes: its workspace goes, and its checkout stays (`close`). One still working is kept
 * in `closing`, which `releaseReviewers` asks again: a not-convinced verdict starts a round, and no watch reads this run until it ends.
 * A re-review's reviewer is the exception (A11-156): the block that stands at its head is the one it answers, so it closes once it has posted its own review, or has ended its turn. One that ended its turn owing its verdict
 * is kept until a retry is scheduled for it (HEY-145), so the look that prompts it does not close it.
 * @param on the reviewed head
 */
export async function closeAnsweredReviewer(on: ReviewedHead): Promise<void> {
  const { ctx: context, reviewer, url, state } = on;
  const ref = { pr: url, head: state.head };
  const verdict = reviewVerdict(state.reviews, state.head);
  const awaitingOwn = await isAwaitingOwnVerdict(on, verdict);
  if (verdict !== null && !awaitingOwn) recordReviewBeside(context, { pr: url, head: state.head, verdict, posted: newestReviewOn(state.reviews, state.head)?.at ?? context.now() });
  if (verdict === null || awaitingOwn || !await reviewer.live(ref)) return;
  await closeOwnReviewer(context, reviewer, ref);
}

async function isAwaitingOwnVerdict(on: ReviewedHead, verdict: Verdict | null): Promise<boolean> {
  const { ctx: context, reviewer, url, state } = on;
  const key = `${url}@${state.head}`;
  if (!context.reviewerRereviewed.has(key) || hasPostedItsOwn(on)) return false;
  return canBeAnswered(verdict) && (await reviewer.settled({ pr: url, head: state.head }) === "working" || await isKeptForItsVerdict(on));
}

/** Whether the re-reviewer of the head of `url` at `state`, in the pool `context`, has posted a review since it started: its turn's verdict is no longer owed, however long `settled` takes to call the turn over (HEY-559). */
function hasPostedItsOwn({ ctx: context, url, state }: ReviewedHead): boolean {
  const look = context.reviewerMemory.looks.get(`${url}@${state.head}`);
  return look !== undefined && isReviewPostedSince(state.reviews, state.head, startOfLook(look));
}

async function closeOwnReviewer(context: PoolContext, reviewer: ReviewerPort, ref: ReviewerRef): Promise<void> {
  const key = `${ref.pr}@${ref.head}`;
  const answer = await closeReviewer(context, reviewer, ref);
  if ("refusal" in answer) {
    log(answer.refusal);
    context.closing.delete(key);
  } else if (answer.state === "busy") context.closing.set(key, ref);
  else context.closing.delete(key);
}

/** Whether the ended re-reviewer of the head of `on` is still to be asked for its verdict (HEY-145): it owes one, and no retry, which would replace it, is scheduled. */
async function isKeptForItsVerdict(on: ReviewedHead): Promise<boolean> {
  const { ctx: context, url, state } = on;
  const key = `${url}@${state.head}`;
  const owed = unpostedRereviewOf(on);
  if (owed === null || context.reviewerReposts.get(key)?.retryAt !== undefined) return false;
  return !isAwaitingAnswer(context, url, key) && !await owed.handedOver();
}
