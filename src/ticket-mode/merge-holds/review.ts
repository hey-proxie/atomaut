/**
 * The review's hold (HEY-371): a pull request a trusted review sent back, or one whose changed patch is being reviewed again, is kept out of the merge queue, since an approval of an earlier head leaves it armed and GitHub removes nothing for a later review.
 * It is one more reason on the record of `merge-holds.json`, placed and lifted by the sweep like any other. The pass of green heads calls {@link reconcileHolds} for every open pull request it reads.
 *
 * @module
 */
import { attemptAsync } from "../../lib/attempt.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import { heldBy } from "../pool/standoff/pool-standoff/rereview-record.ts";
import { accountNameOf, isReviewerAuthor, isReviewPostedAt, reviewVerdict } from "../reviewer-port/reviewer-port.ts";
import { askHoldLine } from "./ask.ts";
import { reviewHoldLine } from "./decide.ts";
import type { Hold, ReviewHold } from "./decide.types.ts";
import { noteOf } from "./person.ts";
import type { ReviewEnding, ReviewRecording, ReviewStanding } from "./review.types.ts";
import { didTellIfMergedSentBack, reviewHeldPulls, sentBackBy, trustedVerdictsAt, writeReviewHoldSignals } from "./review-told.ts";
import { reconcileRoundScope } from "./round-reads.ts";
import { amendHolds, recordedHolds } from "./store.ts";
import { reconcileAskHold, sweepAfterRunning } from "./sweep.ts";

/** Bring what holds the open pull request at `url`, read as `state`, up to date on `context`: a round's record of it (`reconcileRoundScope`), its review's reason ({@link reconcileReviewHold}) and a parked run's ask (`reconcileAskHold`). */
export async function reconcileHolds(context: PoolContext, url: string, state: ReviewState): Promise<void> {
  await reconcileRoundScope(context, url, { head: state.head, isApproved: isApprovedAtHead(context, url, state) });
  await reconcileReviewHold(context, url, state);
  await reconcileAskHold(context, url, state.head);
}

/** Whether the `head` of `url` has an approval among its `reviews`, or one carried to it on `context`. */
const isApprovedAtHead = (context: PoolContext, url: string, { head, reviews }: ReviewState): boolean =>
  reviews.some((review) => review.state === "APPROVED" && review.commit === head) || context.reviewerMemory.carried.has(`${url}@${head}`);

/** Record or end, on the board `context`, the review's hold on the open pull request at `url`, read as `state`, and have the code host follow at once. */
async function reconcileReviewHold(context: PoolContext, url: string, state: ReviewState): Promise<void> {
  if (context.codeHost.holdFromQueue === undefined) return;
  const held = recordedHolds(context.settings.stateDir);
  if (held === null) return;
  if (await didChangeReview(context, url, { state, known: held[url] })) await follow(context);
}

/** Have the code host of `context` follow what was just recorded, and bring the items a person sees up to date. */
async function follow(context: PoolContext): Promise<void> {
  await sweepAfterRunning(context);
  writeReviewHoldSignals(context);
}

/** Bring the record of `url` on `context`, `known` until now, to what its review wants by `state`, and answer whether the record changed. */
async function didChangeReview(context: PoolContext, url: string, { state, known }: ReviewStanding): Promise<boolean> {
  const wanted = sentBackBy(context, url, state) ?? rereviewOf(context, url, state);
  if (wanted !== null) return !isRecorded(known, wanted) && didRecordHold(context, url, { wanted, known });
  if (known?.review === undefined || !isEnded(context, url, { state, held: known.review })) return false;
  dropReview(context, url);
  return true;
}

const isRecorded = (known: Hold | undefined, { head, by }: ReviewHold): boolean => known?.review?.head === head && known.review.by === by;

/** The hold of a re-review under way of `url` on `context`: a reviewer was started for `head`, has posted none of the `reviews` there, no approval carried to it, and an earlier commit's approval is what leaves it armed. */
function rereviewOf(context: PoolContext, url: string, { head, reviews }: ReviewState): ReviewHold | null {
  const key = `${url}@${head}`;
  if (!context.reviewerStarted.has(key) || context.reviewerMemory.carried.has(key) || isReviewPostedAt(reviews, head)) return null;
  const wasApproved = reviews.some((review) => isReviewerAuthor(review.author) && review.state === "APPROVED" && review.commit !== head);
  return wasApproved ? { head, by: null } : null;
}

/** Whether the `held` reason of `url` has been answered at the head of `state`, given that no block stands there: the reviewer approved it or the approval carried to it on `context`, or whoever blocked has answered. A push alone ends nothing. */
function isEnded(context: PoolContext, url: string, { state, held }: ReviewEnding): boolean {
  return reviewVerdict(state.reviews, state.head) === "convinced" || context.reviewerMemory.carried.has(`${url}@${state.head}`) || isAnsweredByBlocker(state, held);
}

/** Whether who blocked at `head`, `by`, approved the head of `state`, or a person dismissed that review and no other block stands where it was. A re-review, which nobody blocked, ends with a dismissal of the reviewer's at `head`. */
function isAnsweredByBlocker(state: ReviewState, { head, by }: ReviewHold): boolean {
  const isTheirs = (author: string): boolean => (by === null ? isReviewerAuthor(author) : accountNameOf(author) === accountNameOf(by));
  const verdicts = trustedVerdictsAt(state, head);
  const isDismissed = verdicts.some((review) => isTheirs(review.author) && review.state === "DISMISSED") && verdicts.every((review) => review.state !== "CHANGES_REQUESTED");
  return isDismissed || (by !== null && trustedVerdictsAt(state, state.head).some((review) => isTheirs(review.author) && review.state === "APPROVED"));
}

/** Record the `wanted` hold on `url`, `known` until now, on the board `context`, and answer whether it was: one the board holds for nothing yet is recorded only while it is queued or armed. */
async function didRecordHold(context: PoolContext, url: string, { wanted, known }: ReviewRecording): Promise<boolean> {
  if (known === undefined && !(await isOnItsWay(context, url))) return false;
  const key = heldBy(context, url)?.ticket.key ?? pullLabel(url);
  const added: Hold = { key, since: context.now(), refused: true, forPerson: true, review: wanted };
  amendHolds(context.settings.stateDir, (holds) => ({ ...holds, [url]: holds[url] === undefined ? added : { ...holds[url], review: wanted } }));
  log(`${url}: ${reviewHoldLine(wanted)}`);
  return true;
}

/** Whether the pull request at `url` is in the merge queue or armed to enter it, by the code host of `context`. One that cannot be read may be, so it counts; one that has merged is told and does not. */
async function isOnItsWay(context: PoolContext, url: string): Promise<boolean> {
  const read = await attemptAsync(async () => context.codeHost.readPullRecord?.(url));
  if (!read.ok || !read.value) return true;
  if (read.value.state === "merged") await didTellIfMergedSentBack(context, url);
  return read.value.state === "open" && (read.value.merge.queued || read.value.merge.armed);
}

/** Take the review's reason off the record of `url` on `context`: the sweep lifts the label when nothing else wants it. */
function dropReview(context: PoolContext, url: string): void {
  amendHolds(context.settings.stateDir, (holds) => (holds[url] === undefined ? holds : { ...holds, [url]: withoutKeys(holds[url], "review") }));
  log(`${url}: its review holds it from the merge queue no more`);
}

/** The end of the review's hold on the pull request at `url`, which is `state` now, on `context`: a merge is told when its review had asked for changes, and the reason goes. False when the merge could not be read, so it is asked again. */
export async function didSettleClosedReviewHold(context: PoolContext, url: string, state: string): Promise<boolean> {
  if (state === "MERGED" && !(await didTellIfMergedSentBack(context, url))) return false;
  if (recordedHolds(context.settings.stateDir)?.[url]?.review !== undefined) {
    dropReview(context, url);
    await follow(context);
  }
  return true;
}

/** What a pull request held on purpose (HEY-561) reads in place of `awaiting review`: no review of it starts. */
const HELD_REVIEW_LINE = "held on purpose, not reviewed until it is released";

/** The review `lines` of the pull requests, by address, with a review's or an ask's hold said after the line of each one whose run on `context` is not finished: a finished run's card says it by its queue note, and one a round is due for does not show that. */
export function withBoardHolds(context: PoolContext, lines: readonly (readonly [string, string])[]): (readonly [string, string])[] {
  const holds = recordedHolds(context.settings.stateDir) ?? {};
  return lines.map(([url, line]) => {
    if (holds[url]?.onPurpose !== undefined && line.startsWith("awaiting review")) return [url, HELD_REVIEW_LINE];
    const note = heldBy(context, url)?.phase === "finished" ? null : boardNoteOf(holds[url]);
    return [url, note === null ? line : `${line}; ${note}`];
  });
}

/** The note of the review's hold of `hold`, else of its ask's, or null when it has neither. */
function boardNoteOf(hold: Hold | undefined): string | null {
  if (hold?.review !== undefined) return noteOf(hold, reviewHoldLine(hold.review));
  return hold?.ask === undefined ? null : noteOf(hold, askHoldLine(hold.key, hold.ask));
}

/** Once a pass on `context`: ask again for any review's hold the code host refused, and bring the items a person sees up to date. */
export async function retryReviewHolds(context: PoolContext): Promise<void> {
  const holds = Object.values(recordedHolds(context.settings.stateDir) ?? {});
  if (holds.some(({ review, refused }) => review !== undefined && refused === true)) await sweepAfterRunning(context);
  writeReviewHoldSignals(context);
}

/** End every review's hold on `context` when the board has no reviewer configured to answer one. A reviewer that is required and cannot start ends none, nor does one the activation did not give (HEY-66), which a restart brings back. */
export async function endReviewHolds(context: PoolContext): Promise<void> {
  const held = reviewHeldPulls(context.settings.stateDir);
  if (context.reviewerState !== "none" || context.reviewerMissing?.isNoneLoaded === true || held.length === 0) return;
  for (const url of held) dropReview(context, url);
  await follow(context);
}
