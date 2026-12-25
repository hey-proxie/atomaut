// @ts-check
/**
 * What a re-review that posted no verdict still owes its head (HEY-145): whether it owes one, and what counts as its verdict
 *
 * A RE-REVIEW ANSWERS A HEAD THAT ALREADY CARRIES A REVIEW, so "a review is posted at the head" says nothing of it: the test is a review posted SINCE the re-review started, the time of the head's look. One that ended without
 * that gets the first review's cycle (A11-83, A11-459, A11-485): its verdict file is posted again, its reviewer prompted once, one fresh re-review started, and then a retry scheduled. `pool-reviewers.ts` runs the cycle and
 * makes the starts; this module says what the cycle is after, and imports nothing of it.
 *
 * A VERDICT THE DOOR REFUSED IS NOT UNPOSTED: it is a stand-off's (A11-290), and posting it again would only be refused again. The reviewer's checkout, where the door's copy of it is, is read only once the reviewer has ended,
 * and no more once it is found there. Nor is a verdict owed for a head the deciding agent has (A11-553): its decision is what the next re-review is briefed with.
 *
 * A head rebased with an equal patch carries no review of its own, so it is not this module's: its refused verdict is stopped by the first review's cycle (HEY-250, `isRefusedOverEarlier`).
 */
import { readFileSync, statSync } from "node:fs";
import { attempt } from "../../lib/attempt.ts";
import { reviewVerdict as readVerdict } from "../../review/review-verdict.ts";
import type { Review } from "../../plugins/contracts/code-host.ts";
import type { ReviewBrief, ReviewerRef } from "../../plugins/contracts/reviewer.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { heldBy, refusedSince, rereviewRecorded } from "../pool/standoff/pool-standoff.ts";
import { decisionVerdict, canBeAnswered, isReviewPostedSince, reviewVerdict, type ReviewerPort, type ReviewState } from "../reviewer-port/reviewer-port.ts";
import type { Look } from "../reviewer-port/reviewer-memory-file.types.ts";

/** A re-review that has posted no verdict: when it started, what its brief was told had answered the review, and how its verdict is told from the one it answers. */
export type UnpostedRereview = Readonly<{
  since: number;
  answered: ReviewBrief["rereview"];
  posted: (reviews: readonly Review[]) => boolean;
  /** The verdict file the re-reviewer wrote: an older one is the first review's, which is posted already. */
  fileOf: () => string | null;
  /**
   * Whether its verdict is not the board's to post: the door refused it, which makes the head the stand-off's, or it asks what the head's standing `needs a decision` already asks, which the door does not post twice. It reads the reviewer's
   * checkout, so it is asked only once the reviewer has ended.
   */
  handedOver: () => boolean;
}>;

/** Where a re-review is looked for: the pool, its reviewer, and the pull request with its state. */
type PullAtHead = Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; url: string; state: ReviewState }>;

/** One re-review: the pull request and head it is of, and when it started. */
type Began = Readonly<{ url: string; head: string; since: number }>;

/**
 * The re-review of the head of `on` that has posted no verdict, or null when the head is owed none: it was never re-reviewed, its review can no longer be answered, the re-review is waiting for room on the host (HEY-143), its verdict is
 * posted or found to be another's to post, or the run's stand-off has the head. It says nothing of whether the reviewer is still working.
 */
export function unpostedRereviewOf(on: PullAtHead): UnpostedRereview | null {
  const { ctx, url, state } = on;
  const key = `${url}@${state.head}`;
  const look = ctx.reviewerMemory.looks.get(key);
  if (look === undefined || !mayOwe(on, key)) return null;
  const began = { url, head: state.head, since: look.at };
  return isSettled(on, began) || isTakenOver(on, began) ? null : owedBy(on, began, look);
}

/** Whether the head `key`, in the pool `ctx` and with the pull request's `state`, was re-reviewed, waits for no room on the host, and has a review that may still be answered. */
const mayOwe = ({ ctx, state }: PullAtHead, key: string): boolean =>
  ctx.reviewerRereviewed.has(key) && !ctx.fit.owed.has(key) && canBeAnswered(reviewVerdict(state.reviews, state.head));

/** Whether the re-review `began` has its verdict where it belongs: a review posted since it started, among those of `state`, or the record in the pool `ctx` of its refused one. */
const isSettled = ({ ctx, state }: PullAtHead, began: Began): boolean => isReviewPostedSince(state.reviews, began.head, began.since) || rereviewRecorded(ctx, began);

/** Whether the re-review `began` is no longer the one to ask: the pool `ctx` found its verdict to be another's to post, or the stand-off has the head. */
const isTakenOver = ({ ctx }: PullAtHead, began: Began): boolean => ctx.refusedHeads.has(handedKey(began)) || isStandingOff(ctx, began);

/** Whether the run's stand-off, in the pool `ctx`, has the head of the re-review `began`: the deciding agent is to decide it, or has decided since that re-review started. */
function isStandingOff(ctx: PoolContext, began: Began): boolean {
  const standoff = heldBy(ctx, began.url)?.standoff;
  if (standoff?.url !== began.url || standoff.head !== began.head) return false;
  return standoff.stage === "open" || standoff.stage === "planner" || (standoff.decidedAt ?? 0) > began.since;
}

/** What the pool remembers the re-review of `head` of `url` that started at `since` under, once its verdict is another's to post. PURE. */
const handedKey = ({ url, head, since }: Began): string => `${url}@${head}#handed-over@${since}`;

/** What the re-review `began` of `on`, whose head has the look `look`, still owes. */
function owedBy(on: PullAtHead, began: Began, look: Look): UnpostedRereview {
  const { url, head, since } = began;
  const posted = (reviews: readonly Review[]): boolean => isReviewPostedSince(reviews, head, since);
  const fileOf = (): string | null => fileWrittenSince(on.reviewer, { pr: url, head }, since);
  return { since, answered: look.rereview, posted, fileOf, handedOver: () => isHandedOver(on, began, fileOf()) };
}

/** Whether the verdict of the re-review `began`, in `file` if it wrote one, is another's to post: asked of the `reviewer`'s checkout and the pull request's `state`. One that is, is remembered in the pool `ctx`, so the checkout is read for it once. */
function isHandedOver({ ctx, reviewer, state }: PullAtHead, began: Began, file: string | null): boolean {
  const over = refusedSince(reviewer, { pr: began.url, head: began.head }, began.since) || repeatsStandingQuestion(file, state);
  if (over) ctx.refusedHeads.add(handedKey(began));
  return over;
}

/** The verdict file of the `reviewer` for `ref` when it was written at `since` or after, else null. A file that has gone since it was listed is none. */
export function fileWrittenSince(reviewer: ReviewerPort, ref: ReviewerRef, since: number): string | null {
  const file = reviewer.verdictFileOf(ref);
  if (file === null) return null;
  const written = attempt(() => statSync(file).mtimeMs);
  return written.ok && written.value >= since ? file : null;
}

/**
 * Whether the verdict `file` asks what the head's standing `needs a decision`, in `state`, already asks. The door posts nothing for such a repeat and says it went well (HEY-118), so no newer review ever appears: the verdict is on the pull request.
 */
function repeatsStandingQuestion(file: string | null, state: ReviewState): boolean {
  const standing = decisionVerdict(state.reviews, state.head)?.body;
  if (file === null || standing === undefined) return false;
  const read = attempt(() => readFileSync(file, "utf8"));
  return read.ok && readVerdict(read.value).verdict === "needs-decision" && questionOf(read.value) === questionOf(standing);
}

/** The verdict `text` without the trailer the door's wrapper appends and its trailing space, so a posted one compares with the file it was posted from. PURE. */
const questionOf = (text: string): string => text.replaceAll("\r\n", "\n").trimEnd().replace(/<!-- decided-by:[^>]*-->$/, "").trimEnd();
