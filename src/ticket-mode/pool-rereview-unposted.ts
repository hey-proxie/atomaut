// @ts-check
// module: what a re-review that posted no verdict still owes its head (HEY-145) -- whether it owes one, and what counts as its verdict
//
// A RE-REVIEW ANSWERS A HEAD THAT ALREADY CARRIES A REVIEW, so "a review is posted at the head" says nothing of it: the test is a review posted SINCE the re-review started, the time of the head's look. One that ended without
// that gets the first review's cycle (A11-83, A11-459, A11-485): its verdict file is posted again, its reviewer prompted once, one fresh re-review started, and then a retry scheduled. `pool-reviewers.ts` runs the cycle and
// makes the starts; this module says what the cycle is after, and imports nothing of it.
//
// A VERDICT THE DOOR REFUSED IS NOT UNPOSTED: it is a stand-off's (A11-290), and posting it again would only be refused again. The reviewer's checkout, where the door's copy of it is, is read only once the reviewer has ended,
// and no more once the stand-off is recorded. Nor is one owed for a head the deciding agent has (A11-553): its decision is what the next re-review is briefed with.
import { readFileSync, statSync } from "node:fs";
import { attempt } from "../lib/attempt.ts";
import { reviewVerdict as readVerdict } from "../review-verdict.ts";
import type { Review } from "../plugins/contracts/code-host.ts";
import type { ReviewBrief, ReviewerRef } from "../plugins/contracts/reviewer.ts";
import type { PoolContext } from "./pool-context.ts";
import { heldBy, refusedSince, rereviewRecorded } from "./pool-standoff.ts";
import { decisionVerdict, mayBeAnswered, reviewPostedSince, reviewVerdict, type ReviewerPort, type ReviewState } from "./reviewer-port.ts";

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
type Head = Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; url: string; state: ReviewState }>;

/**
 * The re-review of the head that has posted no verdict, or null when the head is owed none: it was never re-reviewed, its review can no longer be answered, the re-review is waiting for room on the host (HEY-143), its verdict is posted, its
 * refused verdict is recorded, or the run's stand-off has the head. It says nothing of whether the reviewer is still working.
 *
 * @param head the pool, reviewer and pull request
 */
export function unpostedRereviewOf({ ctx, reviewer, url, state }: Head): UnpostedRereview | null {
  const key = `${url}@${state.head}`;
  const look = ctx.reviewerMemory.looks.get(key);
  if (!ctx.reviewerRereviewed.has(key) || look === undefined || ctx.fit.owed.has(key) || !mayBeAnswered(reviewVerdict(state.reviews, state.head))) return null;
  const since = look.at;
  const posted = (reviews: readonly Review[]): boolean => reviewPostedSince(reviews, state.head, since);
  const began = { url, head: state.head, since };
  // A verdict found to be another's to post stays so: it is remembered, so the checkout is read for it once.
  const handed = `${key}#handed-over@${since}`;
  if (posted(state.reviews) || ctx.refusedHeads.has(handed) || rereviewRecorded(ctx, began) || isStandingOff(ctx, began)) return null;
  const ref = { pr: url, head: state.head };
  const fileOf = () => fileWrittenSince(reviewer, ref, since);
  const handedOver = (): boolean => {
    const over = refusedSince(reviewer, ref, since) || repeatsStandingQuestion(fileOf(), state);
    if (over) ctx.refusedHeads.add(handed);
    return over;
  };
  return { since, answered: look.rereview, posted, fileOf, handedOver };
}

/** Whether the run's stand-off has the head: the deciding agent is to decide it, or has decided since the re-review started, so that re-review's verdict is no longer the one owed. */
function isStandingOff(ctx: PoolContext, { url, head, since }: Readonly<{ url: string; head: string; since: number }>): boolean {
  const standoff = heldBy(ctx, url)?.standoff;
  if (standoff?.url !== url || standoff.head !== head) return false;
  return standoff.stage === "open" || standoff.stage === "planner" || (standoff.decidedAt ?? 0) > since;
}

/** The verdict file of the reviewer for `ref` when it was written at `since` or after, else null. A file that has gone since it was listed is none. */
function fileWrittenSince(reviewer: ReviewerPort, ref: ReviewerRef, since: number): string | null {
  const file = reviewer.verdictFileOf(ref);
  if (file === null) return null;
  const written = attempt(() => statSync(file).mtimeMs);
  return written.ok && written.value >= since ? file : null;
}

/** A posted verdict without the trailer the door's wrapper appends and its trailing space, so it compares with the file it was posted from. PURE. */
const questionOf = (text: string): string => text.replaceAll("\r\n", "\n").trimEnd().replace(/<!-- decided-by:[^>]*-->$/, "").trimEnd();

/**
 * Whether the verdict file asks what the head's standing `needs a decision` already asks. The door posts nothing for such a repeat and says it went well (HEY-118), so no newer review ever appears: the verdict is on the pull request.
 *
 * @param file the re-reviewer's verdict file, or null when it wrote none
 * @param state what the code host says of the pull request
 */
function repeatsStandingQuestion(file: string | null, state: ReviewState): boolean {
  const standing = decisionVerdict(state.reviews, state.head)?.body;
  if (file === null || standing === undefined) return false;
  const read = attempt(() => readFileSync(file, "utf8"));
  return read.ok && readVerdict(read.value).verdict === "needs-decision" && questionOf(read.value) === questionOf(standing);
}
