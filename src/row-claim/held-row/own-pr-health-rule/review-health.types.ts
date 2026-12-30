import type { ReviewDispute } from "../../index.types.ts";

/**
 * One open pull request's review health. `reviewDecision` is GitHub's own field, which outlives the head it was posted on; `dispute` is `null` unless two different named reviewers disagree at that head.
 * `authorCommitsSinceReview` counts the non-merge commits authored by the answerer (the pull request's author, or a session's `claude` co-author) committed after the latest refusal, which tells "nobody has answered" from "answered, waiting on a re-read". Absent reads as zero.
 */
export type PrReviewHealth = { number: number, head: string, reviewDecision: string | null,
  dispute: ReviewDispute | null, authorCommitsSinceReview?: number };

/** The error a failed `gh` call threw, as far as its error stream is read. */
export type StderrCarrier = { stderr?: unknown };
