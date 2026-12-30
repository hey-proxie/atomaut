// @ts-check
/**
 * What a re-review that posted no verdict still owes its head (HEY-145): whether it owes one, and what counts as its verdict
 *
 * A RE-REVIEW ANSWERS A HEAD THAT ALREADY CARRIES A REVIEW, so "a review is posted at the head" says nothing of it: the test is a review posted SINCE the re-review started, the time of the head's look. One that ended without
 * that gets the first review's cycle (A11-83, A11-459, A11-485): its verdict file is posted again, its reviewer replaced by a fresh one, one fresh re-review started, and then a retry scheduled. `pool-reviewers.ts` runs the cycle and
 * makes the starts; this module says what the cycle is after, and imports nothing of it.
 *
 * A VERDICT THE DOOR REFUSED IS NOT UNPOSTED: it is a stand-off's (A11-290), and posting it again would only be refused again. The reviewer's checkout, where the door's copy of it is, is read only once the reviewer has ended,
 * and no more once it is found there. Nor is a verdict owed for a head the deciding agent has (A11-553): its decision is what the next re-review is briefed with.
 *
 * A head rebased with an equal patch carries no review of its own, so it is not this module's: its refused verdict is stopped by the first review's cycle (HEY-250, `isRefusedOverEarlier`).
 */
import { readFileSync, statSync } from "node:fs";

import { attempt } from "../../lib/attempt.ts";
import type { Review } from "../../plugins/contracts/code-host/review.types.ts";
import type { ReviewerRef } from "../../plugins/contracts/reviewer.types.ts";
import { reviewVerdict as readVerdict } from "../../review/review-verdict.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { wasRefusedSince } from "../pool/standoff/pool-standoff.ts";
import { heldBy, isRereviewRecorded } from "../pool/standoff/pool-standoff/rereview-record.ts";
import type { Look } from "../reviewer-port/reviewer-memory-file.types.ts";
import type { ReviewerPort, ReviewState } from "../reviewer-port/reviewer-port.ts";
import { canBeAnswered, decisionVerdict, isReviewPostedSince, reviewVerdict } from "../reviewer-port/reviewer-port.ts";
import type { Began, PullAtHead, UnpostedRereview } from "./pool-rereview-unposted.types.ts";




/**
 * The re-review of the head of `on` that has posted no verdict, or null when the head is owed none: it was never re-reviewed, its review can no longer be answered, the re-review is waiting for room on the host (HEY-143), its verdict is
 * posted or found to be another's to post, or the run's stand-off has the head. It says nothing of whether the reviewer is still working.
 */
export function unpostedRereviewOf(on: PullAtHead): UnpostedRereview | null {
  const { ctx: context, url, state } = on;
  const key = `${url}@${state.head}`;
  const look = context.reviewerMemory.looks.get(key);
  if (look === undefined || !canOwe(on, key)) return null;
  const began = { url, head: state.head, since: look.at };
  return isSettled(on, began) || isTakenOver(on, began) ? null : owedBy(on, began, look);
}

/**
 * Whether the head `key`, in the pool `ctx` and with the pull request's `state`, was re-reviewed, waits for no room on the host, and has a review that may still be answered.
 * @param context The pool context.
 * @param context.ctx The pool context.
 * @param context.state The head's review state.
 */
const canOwe = ({ ctx: context, state }: PullAtHead, key: string): boolean =>
  context.reviewerRereviewed.has(key) && !context.fit.owed.has(key) && canBeAnswered(reviewVerdict(state.reviews, state.head));

/**
 * Whether the re-review `began` has its verdict where it belongs: a review posted since it started, among those of `state`, or the record in the pool `ctx` of its refused one.
 * @param context The pool context.
 * @param context.ctx The pool context.
 * @param context.state The head's review state.
 */
const isSettled = ({ ctx: context, state }: PullAtHead, began: Began): boolean => isReviewPostedSince(state.reviews, began.head, began.since) || isRereviewRecorded(context, began);

/**
 * Whether the re-review `began` is no longer the one to ask: the pool `ctx` found its verdict to be another's to post, or the stand-off has the head.
 * @param context The pool context.
 * @param context.ctx The pool context.
 */
const isTakenOver = ({ ctx: context }: PullAtHead, began: Began): boolean => context.refusedHeads.has(handedKey(began)) || isStandingOff(context, began);

/**
 * Whether the run's stand-off, in the pool `ctx`, has the head of the re-review `began`: the deciding agent is to decide it, or has decided since that re-review started.
 * @param context The pool context.
 */
function isStandingOff(context: PoolContext, began: Began): boolean {
  const standoff = heldBy(context, began.url)?.standoff;
  if (standoff?.url !== began.url || standoff.head !== began.head) return false;
  return standoff.stage === "open" || standoff.stage === "planner" || (standoff.decidedAt ?? 0) > began.since;
}

/** What the pool remembers the re-review `began` under, once it repeated the standing question. PURE. */
const repeatedKey = (began: Began): string => `${handedKey(began)}#repeat`;

/** What the pool remembers the re-review of `head` of `url` that started at `since` under, once its verdict is another's to post. PURE. */
const handedKey = ({ url, head, since }: Began): string => `${url}@${head}#handed-over@${since}`;

/** Whether the pool `context` found the re-review `began` to repeat the standing question, which the door drops (HEY-466). */
export const isRepeatSince = (context: PoolContext, began: Began): boolean => context.refusedHeads.has(repeatedKey(began));

/** What the re-review `began` of `on`, whose head has the look `look`, still owes. */
function owedBy(on: PullAtHead, began: Began, look: Look): UnpostedRereview {
  const { url, head, since } = began;
  const isPosted = (reviews: readonly Review[]): boolean => isReviewPostedSince(reviews, head, since);
  const fileOf = (): Promise<string | null> => fileWrittenSince(on.reviewer, { pr: url, head }, since);
  return { since, answered: look.rereview, posted: isPosted, fileOf, handedOver: async () => isHandedOver(on, began, await fileOf()) };
}

/**
 * Whether the verdict of the re-review `began`, in `file` if it wrote one, is another's to post: asked of the `reviewer`'s checkout and the pull request's `state`. One that is, is remembered in the pool `ctx`, so the checkout is read for it once.
 * @param context The pool context.
 * @param context.state The head's review state.
 * @param context.reviewer The reviewer.
 * @param context.ctx The pool context.
 */
async function isHandedOver({ ctx: context, reviewer, state }: PullAtHead, began: Began, file: string | null): Promise<boolean> {
  const isRepeat = doesRepeatStandingQuestion(file, state);
  if (isRepeat) context.refusedHeads.add(repeatedKey(began));
  const over = isRepeat || await wasRefusedSince(reviewer, { pr: began.url, head: began.head }, began.since);
  if (over) context.refusedHeads.add(handedKey(began));
  return over;
}

/** The verdict file of the `reviewer` for `ref` when it was written at `since` or after, else null. A file that has gone since it was listed is none. */
export async function fileWrittenSince(reviewer: ReviewerPort, ref: ReviewerRef, since: number): Promise<string | null> {
  const file = await reviewer.verdictFileOf(ref);
  if (file === null) return null;
  const written = attempt(() => statSync(file).mtimeMs);
  return written.ok && written.value >= since ? file : null;
}

/**
 * Whether the verdict `file` asks what the head's standing `needs a decision`, in `state`, already asks. The door posts nothing for such a repeat and says it went well (HEY-118), so no newer review ever appears: the verdict is on the pull request.
 */
function doesRepeatStandingQuestion(file: string | null, state: ReviewState): boolean {
  const standing = decisionVerdict(state.reviews, state.head)?.body;
  if (file === null || standing === undefined) return false;
  const read = attempt(() => readFileSync(file, "utf8"));
  return read.ok && readVerdict(read.value).verdict === "needs-decision" && questionOf(read.value) === questionOf(standing);
}

/** The verdict `text` without the trailer the door's wrapper appends and its trailing space, so a posted one compares with the file it was posted from. PURE. */
const questionOf = (text: string): string => text.replaceAll("\r\n", "\n").trimEnd().replace(/<!-- decided-by:[^>]*-->$/, "").trimEnd();
