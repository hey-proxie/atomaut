/**
 * The review's hold (HEY-371): a pull request a trusted review sent back, or one whose changed patch is being reviewed again, is kept out of the merge queue, since an approval of an earlier head leaves it armed and GitHub removes nothing for a later review.
 * It is one more reason on the record of `merge-holds.json`, placed and lifted by the sweep like any other. The pass of green heads calls {@link reconcileReviewHold} for every open pull request it reads.
 *
 * @module
 */
import { attemptAsync } from "../../lib/attempt.ts";
import { withoutKeys } from "../../lib/without-keys.ts";
import type { ReviewState } from "../../plugins/contracts/code-host.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { log } from "../pool/pool-state.ts";
import { heldBy } from "../pool/standoff/pool-standoff.ts";
import { isReviewerAuthor, reviewPostedAt, reviewVerdict } from "../reviewer-port/reviewer-port.ts";
import { reviewHoldLine, type Hold, type ReviewHold } from "./decide.ts";
import { reviewHeldPulls, sentBackBy, tellIfMergedSentBack, trustedVerdictsAt, writeReviewHoldSignals } from "./review-told.ts";
import { amendHolds, recordedHolds } from "./store.ts";
import { sweepAfterRunning } from "./sweep.ts";

/** Record or end, on the board `ctx`, the review's hold on the open pull request at `url`, read as `state`, and have the code host follow at once. */
export async function reconcileReviewHold(ctx: PoolContext, url: string, state: ReviewState): Promise<void> {
  if (ctx.codeHost.holdFromQueue === undefined) return;
  const held = recordedHolds(ctx.settings.stateDir);
  if (held === null) return;
  if (await recordedReview(ctx, url, { state, known: held[url] })) await follow(ctx);
}

/** Have the code host of `ctx` follow what was just recorded, and bring the items a person sees up to date. */
async function follow(ctx: PoolContext): Promise<void> {
  await sweepAfterRunning(ctx);
  writeReviewHoldSignals(ctx);
}

/** Bring the record of `url` on `ctx`, `known` until now, to what its review wants by `state`, and answer whether a review's hold is, or was until now, on it. */
async function recordedReview(ctx: PoolContext, url: string, { state, known }: Readonly<{ state: ReviewState; known: Hold | undefined }>): Promise<boolean> {
  const wanted = sentBackBy(ctx, url, state) ?? rereviewOf(ctx, url, state);
  if (wanted !== null) return isRecorded(known, wanted) || recordHold(ctx, url, { wanted, known });
  if (known?.review === undefined) return false;
  if (isEnded(ctx, url, state)) dropReview(ctx, url);
  return true;
}

const isRecorded = (known: Hold | undefined, { head, by }: ReviewHold): boolean => known?.review?.head === head && known.review.by === by;

/** The hold of a re-review under way of `url` on `ctx`: a reviewer was started for `head`, has posted none of the `reviews` there, no approval carried to it, and an earlier commit's approval is what leaves it armed. */
function rereviewOf(ctx: PoolContext, url: string, { head, reviews }: ReviewState): ReviewHold | null {
  const key = `${url}@${head}`;
  if (!ctx.reviewerStarted.has(key) || ctx.reviewerMemory.carried.has(key) || reviewPostedAt(reviews, head)) return null;
  const wasApproved = reviews.some((review) => isReviewerAuthor(review.author) && review.state === "APPROVED" && review.commit !== head);
  return wasApproved ? { head, by: null } : null;
}

/** Whether what held `url` has been answered at the head of `state`, given that no block stands there: the reviewer approved it, or the approval carried to it on `ctx`, or a person dismissed the review. A push alone ends nothing. */
function isEnded(ctx: PoolContext, url: string, state: ReviewState): boolean {
  return reviewVerdict(state.reviews, state.head) === "convinced" || ctx.reviewerMemory.carried.has(`${url}@${state.head}`)
    || trustedVerdictsAt(state, state.head).some((review) => review.state === "DISMISSED");
}

/** Record the `wanted` hold on `url`, `known` until now, on the board `ctx`, and answer whether it was: one the board holds for nothing yet is recorded only while it is queued or armed. */
async function recordHold(ctx: PoolContext, url: string, { wanted, known }: Readonly<{ wanted: ReviewHold; known: Hold | undefined }>): Promise<boolean> {
  if (known === undefined && !(await isOnItsWay(ctx, url))) return false;
  const key = heldBy(ctx, url)?.ticket.key ?? pullLabel(url);
  const added: Hold = { key, since: ctx.now(), refused: true, forPerson: true, review: wanted };
  amendHolds(ctx.settings.stateDir, (holds) => ({ ...holds, [url]: holds[url] === undefined ? added : { ...holds[url], review: wanted } }));
  log(`${url}: ${reviewHoldLine(wanted)}`);
  return true;
}

/** Whether the pull request at `url` is in the merge queue or armed to enter it, by the code host of `ctx`. One that cannot be read may be, so it counts; one that has merged is told and does not. */
async function isOnItsWay(ctx: PoolContext, url: string): Promise<boolean> {
  ctx.codeHost.refreshPull?.(url);
  const read = await attemptAsync(async () => ctx.codeHost.readPullRecord?.(url));
  if (!read.ok || !read.value) return true;
  if (read.value.state === "merged") await tellIfMergedSentBack(ctx, url);
  return read.value.state === "open" && (read.value.merge.queued || read.value.merge.armed);
}

/** Take the review's reason off the record of `url` on `ctx`: the sweep lifts the label when nothing else wants it. */
function dropReview(ctx: PoolContext, url: string): void {
  amendHolds(ctx.settings.stateDir, (holds) => (holds[url] === undefined ? holds : { ...holds, [url]: withoutKeys(holds[url], "review") }));
  log(`${url}: its review holds it from the merge queue no more`);
}

/** The end of the review's hold on the pull request at `url`, which is `state` now, on `ctx`: a merge is told when its review had asked for changes, and the reason goes. */
export async function settleClosedReviewHold(ctx: PoolContext, url: string, state: string): Promise<void> {
  if (state === "MERGED") await tellIfMergedSentBack(ctx, url);
  if (recordedHolds(ctx.settings.stateDir)?.[url]?.review === undefined) return;
  dropReview(ctx, url);
  await follow(ctx);
}

/** End every review's hold on `ctx`, a board with no reviewer to answer one. */
export async function endReviewHolds(ctx: PoolContext): Promise<void> {
  const held = reviewHeldPulls(ctx.settings.stateDir);
  if (held.length === 0) return;
  for (const url of held) dropReview(ctx, url);
  await follow(ctx);
}
