/** A review as the attribution reads it: its own address, which REST spells `html_url` and GraphQL `htmlUrl`. */
export type AttributedReview = { html_url?: string; htmlUrl?: string };

/** A commit status as the attribution reads it: REST spells `target_url` and `created_at`, GraphQL `targetUrl` and `createdAt`. */
export type AttributionStatus = { context?: string; state?: string; target_url?: string; targetUrl?: string; created_at?: string; createdAt?: string };

/** The inputs of the parity check of one review: its pull request, the review, and the commit statuses on the review's commit. */
export type ReviewParityInput = { prNumber: number | string; review: AttributedReview; statuses: AttributionStatus[]; };

/** The inputs of the parity check of one commit: its pull request, and the commit statuses on it. */
export type CommitParityInput = { prNumber: number | string; statuses: AttributionStatus[]; };
