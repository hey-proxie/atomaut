/** A pull request as the verdict reader gets it: its author, and the comments and reviews it carries. */
export interface ReviewedPullRequest { readonly author: { readonly login: string }; readonly comments: readonly unknown[]; readonly reviews: readonly unknown[] }

/** The comments and reviews of a pull request that a case gives; a case may leave either one out. */
export interface PullRequestReadings { reviews?: unknown[]; comments?: unknown[] }
