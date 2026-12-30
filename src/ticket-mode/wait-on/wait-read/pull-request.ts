// @ts-check
/** A wait on a pull request: that it merged, or that a review stands on its head. */
import type { ReviewState } from "../../../plugins/contracts/code-host/review.types.ts";
import type { PullFacts,PullRequestWait, Reading } from "../index.types.ts";
import type { WaitSeams } from "../wait-read.types.ts";
import { attempt, unreadable, whyOf } from "./read-values.ts";

export async function readPullRequest(wait: PullRequestWait, seams: WaitSeams): Promise<Reading> {
  const read = await attempt(() => seams.codeHost.readPullState(wait.url));
  if ("error" in read) return unreadable(wait, whyOf(read.error));
  const state = read.value;
  if (state === "MERGED") return { wait, status: "finished", pull: { state, review: null } };
  if (state === "CLOSED") return { wait, status: "failed", pull: { state, review: null } };
  if (state !== "OPEN") return unreadable(wait, "the code host could not read the pull request");
  return wait.until === "merged" ? { wait, status: "pending", pull: { state, review: null } } : readReview(wait, seams);
}

/**
 * An open pull request waited on until reviewed: finished once a review stands on its head. Unreadable when the code host does not say what reviews it has, or throws (the reviewer's gate does not load).
 * @param wait the pull request item
 * @param seams the seams the read is given
 */
async function readReview(wait: PullRequestWait, seams: WaitSeams): Promise<Reading> {
  const read = await attempt(() => seams.codeHost.readReviewState(wait.url));
  if ("error" in read) return unreadable(wait, whyOf(read.error));
  if (read.value === null) return unreadable(wait, "the code host does not say what reviews the pull request has");
  return reviewReading(wait, read.value);
}

function reviewReading(wait: PullRequestWait, state: ReviewState): Reading {
  const review = reviewOnHead(state);
  return { wait, status: review === null ? "pending" : "finished", pull: { state: "OPEN", review } };
}

/**
 * The newest approving or change-requesting review on the head the state names, or null when there is none. A review of an older head is not a review of this one.
 * @param state the pull request's reviews and head
 */
export function reviewOnHead(state: ReviewState): PullFacts["review"] {
  const onHead = state.reviews.filter((review) => review.commit === state.head && (review.state === "APPROVED" || review.state === "CHANGES_REQUESTED")).toSorted((a, b) => b.at - a.at);
  return (onHead[0]?.state as PullFacts["review"]) ?? null;
}
