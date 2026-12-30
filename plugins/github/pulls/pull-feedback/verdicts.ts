import type { PullFeedback, ReviewDecision } from "../../../../src/plugins/contracts/code-host.ts";
import { time } from "../pull-check-reading.ts";
import type { ReviewEntryNode } from "../pull-node.types.ts";
import type { PullNode } from "../pull-snapshot.types.ts";
import { isOtherThan } from "./other-authors.ts";
import type { AuthorPredicate } from "./other-authors.types.ts";
import type { Reading } from "./reading.types.ts";
import type { ReviewDecisionFeedback } from "./verdicts.types.ts";

/** The reviews that take a side on a commit: the newest of them on the head commit says whether it is approved. */
const VERDICT_REVIEWS: ReadonlySet<string> = new Set(["APPROVED", "CHANGES_REQUESTED"]);

/** GitHub's review decisions, as the board words them. */
export const REVIEW_DECISIONS: Readonly<Record<string, ReviewDecision>> = { APPROVED: "approved", CHANGES_REQUESTED: "changes-requested", REVIEW_REQUIRED: "review-required" };

export function reviewOf(reading: Reading): Pick<PullFeedback, "head" | "approvedAtHead" | "base" | "reviewDecision" | "verdictAtHead"> {
  const { pr, head } = reading;
  return {
    head,
    approvedAtHead: isApprovedAtHeadOf(pr, head, reading.others),
    base: typeof pr.baseRefName === "string" ? pr.baseRefName : null,
    ...reviewDecisionOf(pr),
    verdictAtHead: verdictAtHeadOf(pr, head, reading.ask.self) ?? "none",
  };
}

/** Whether `review` takes a side on commit `head`, and an author `isCounted` counts wrote it. A review on an earlier commit says nothing of this one. */
const isVerdictOn = (review: ReviewEntryNode, head: string, isCounted: AuthorPredicate): boolean =>
  VERDICT_REVIEWS.has(String(review.state)) && review.commit?.oid === head && isCounted(review.author ?? null);

/** Whether the head of `pr` is approved: the newest review that rules on `head` says so, counting only the authors `isOtherAuthor` lets. */
function isApprovedAtHeadOf(pr: PullNode, head: string | null, isOtherAuthor: AuthorPredicate): boolean {
  return head !== null && verdictAt(pr.reviews?.nodes ?? [], head, isOtherAuthor) === "approved";
}

/** The review decision of `pr` as the board words it, or nothing when the answer carries none or names one this does not know: absent is not the same as null, which is a branch that requires no review. */
function reviewDecisionOf(pr: PullNode): ReviewDecisionFeedback {
  return pr.reviewDecision === null || Object.hasOwn(REVIEW_DECISIONS, String(pr.reviewDecision)) ? { reviewDecision: pr.reviewDecision === null ? null : REVIEW_DECISIONS[String(pr.reviewDecision)] } : {};
}

/** What the newest review that rules on `head` says of the head of `pr`, counting every author but the workers' own `self`, which does not count for readiness. */
function verdictAtHeadOf(pr: PullNode, head: string | null, self: string): "approved" | "changes-requested" | null {
  return head === null ? null : verdictAt(pr.reviews?.nodes ?? [], head, (author) => isOtherThan(author, [self]));
}

/**
 * What the newest review that {@link isVerdictOn} commit `head` says, or null when none does.
 * @param reviews the reviews of the pull request
 * @param head the head commit's id
 * @param isCounted whether an author's review counts
 */
function verdictAt(reviews: readonly ReviewEntryNode[], head: string, isCounted: AuthorPredicate): "approved" | "changes-requested" | null {
  const at = (review: ReviewEntryNode): number => time(review.submittedAt ?? null) ?? 0;
  const ruling = reviews.filter((review) => isVerdictOn(review, head, isCounted));
  let newest: ReviewEntryNode | null = null;
  for (const review of ruling) if (newest === null || at(review) >= at(newest)) newest = review;
  if (newest === null) return null;
  return newest.state === "APPROVED" ? "approved" : "changes-requested";
}
