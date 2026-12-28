import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The arguments of a read of the keyed comments of a row made since a time. */
export type KeyedCommentsArguments = { repo: string; row: number; marker: string; since: string; run: RowsRun };

/** The arguments of a comment posted on a row. */
export type PostRowCommentArguments = { repo: string; row: number; body: string; run: RowsRun };

/** The arguments of the filing of a new row with its labels. */
export type CreateRowArguments = { repo: string; title: string; labels: string[]; body: string; run: RowsRun };

/** The arguments of the edit of a comment's body. */
export type EditCommentArguments = { repo: string; id: number; body: string; run: RowsRun };

/** The arguments of a read of a pull request's reviews. */
export type PullReviewsArguments = { repo: string; number: number; run: RowsRun };

/** The arguments of a read of the most recently updated merged pull requests. */
export type MergedWindowArguments = { repo: string; window: number; run: RowsRun };

/** The arguments of a read of the open pull requests, with the JSON fields to read. */
export type OpenPullsArguments = { repo: string; fields: string; run: RowsRun };
