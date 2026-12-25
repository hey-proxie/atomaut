/** The options of a comment-only pull request: its number and head commit, and any further fields merged into it. */
export type CommentOnlyOptions = { n?: number; head?: string; [field: string]: unknown };

/** A pull request as the patch reader returns it: its patch ids, when the read was not refused. */
export type PatchedPullRequest = { patchIds?: Record<string, string> };

/** A pull request seen only by its patch ids, which a refused read leaves unset. */
export type PatchIdsField = { patchIds?: unknown };
