// @ts-check
/** The lines the board shows of its reviewer: one warning, and each open pull request's review state. */
import { AWAITING_PERSON_LINE, claimWarning, noReviewerLine, NOT_READ_LINE, pullReviewText,REVIEWER_OFF_LINE } from "../../board-view/pull-reviews/pull-review-state.ts";
import type { PullRead } from "../../board-view/pull-reviews/pull-review-state.types.ts";
import { withBoardHolds } from "../../merge-holds/review.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { boardPullsOf } from "../../pull-reading/kept-pulls.ts";
import { standingRefusalOf } from "../reviewer-look/standing-refusal.ts";

/**
 * The one warning line the board shows of its reviewer, or null: that a reviewer which should start is missing (HEY-66), else that some pull request cannot be claimed for review, or runs without a claim (A11-172).
 * @param context the pool
 */
export function claimWarningOf(context: PoolContext): string | null {
  if (context.reviewerMissing !== null) return context.reviewerMissing.sentence;
  return context.reviewerState === "on" ? claimWarning(context.pullReads.values()) : null;
}

/**
 * The line each open pull request the board opened for a ticket on the queue reads as, with no read of GitHub: `text` for each, whatever phase its run is in (`boardPullsOf`).
 * @param context the pool
 * @param text the line each pull request reads as
 */
const queueLines = (context: PoolContext, text: string): [string, string][] => boardPullsOf(context.store.get(), context.settledPulls).map(({ url }): [string, string] => [url, text]);

/**
 * The review line of each open pull request, by its url, as the board words it (A11-119, A11-161). With a reviewer on, the review state the pool read. With reviews required and the reviewer
 * off, "waiting on the reviewer (off)" for each pull request the sweep listed and each of a run's. With no reviewer and no requirement, "awaiting your review" for each of a run's open pull
 * requests, and nothing else: people review there. A pull request of the board's that the reviewer has not read yet is listed too, so the map has every open pull request of every ticket in any phase.
 * @param context the pool
 */
export function pullReviewsOf(context: PoolContext): Record<string, string> {
  switch (context.reviewerState) {
    case "on": { return Object.fromEntries(withBoardHolds(context, [...queueLines(context, NOT_READ_LINE), ...[...context.pullReads].map(([url, read]): [string, string] => [url, lineOf(context, url, read)])])); }
    case "off-required": { return Object.fromEntries([...[...context.offPulls].map((url): [string, string] => [url, REVIEWER_OFF_LINE]), ...queueLines(context, REVIEWER_OFF_LINE)]); }
    case "none": { return Object.fromEntries(queueLines(context, AWAITING_PERSON_LINE)); }
  }
}


/** What the pull request at `url` of the pool `context`, read as `read`, says: that its reviewer has long been refused (HEY-706), unless one is live or stopped on a dialog, else what its read says. Worked out as the board is served, so it is said on time. */
function lineOf(context: PoolContext, url: string, read: PullRead): string {
  const refused = read.reviewing || read.dialog !== undefined ? null : standingRefusalOf(context, url);
  return refused === null ? pullReviewText(read) : noReviewerLine(refused.since, refused.words);
}
