/** One review of a pull request, as the GraphQL API gives it. */
export type PastReview = Readonly<{ body: string; submittedAt: string | null; author: Readonly<{ login: string }> | null }>;

/** One pull request with its reviews, as the GraphQL API gives it. */
export type PastPull = Readonly<{ url: string; headRefName: string; title: string; reviews: Readonly<{ nodes: readonly PastReview[] }> }>;

/** One page of a repository's pull requests. */
export type PullPage = Readonly<{ data: Readonly<{ repository: Readonly<{ pullRequests: Readonly<{ pageInfo: Readonly<{ hasNextPage: boolean; endCursor: string | null }>; nodes: readonly PastPull[] }> }> }> }>;

/** A pull request's description now, and the whole description each edit of it left, with its time in ms. */
export type BodyRead = Readonly<{ body: string; edits: readonly Readonly<{ at: number; body: string }>[] }>;

/** A pull request's description and its edits as the GraphQL API gives them: an edit's `diff` is the whole description it left. */
export type BodyResource = Readonly<{ data: Readonly<{ resource: Readonly<{ body: string; userContentEdits: Readonly<{ nodes: readonly Readonly<{ editedAt: string; diff: string | null }>[] }> }> }> }>;

/** One page of a repository's pull requests to read: after the cursor, or from the start. */
export type PageAsked = Readonly<{ owner: string; name: string; after: string | null }>;
