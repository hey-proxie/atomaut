import type { PastPull } from "../../src/ticket-mode/auto-answers/past-cases.types.ts";

/** One page of a repository's pull requests. */
export type PullPage = Readonly<{ data: Readonly<{ repository: Readonly<{ pullRequests: Readonly<{ pageInfo: Readonly<{ hasNextPage: boolean; endCursor: string | null }>; nodes: readonly PastPull[] }> }> }> }>;

/** A pull request's description and its edits as the GraphQL API gives them: an edit's `diff` is the whole description it left. */
export type BodyResource = Readonly<{ data: Readonly<{ resource: Readonly<{ body: string; userContentEdits: Readonly<{ nodes: readonly Readonly<{ editedAt: string; diff: string | null }>[] }> }> }> }>;

/** One page of a repository's pull requests to read: after the cursor, or from the start. */
export type PageAsked = Readonly<{ owner: string; name: string; after: string | null }>;
