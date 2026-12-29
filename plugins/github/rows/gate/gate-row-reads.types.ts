import type { RowCommentRead } from "../../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import type { AimedRun, RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The arguments of a read of one row, by its repository and number. */
export type RowArguments = { repo: string; number: number; run: RowsRun };

/** The arguments of a read of one row, by its number, in the repository the call is aimed at. */
export type RowNumberArguments = { number: number; run: RowsRun };

/** The arguments of a read of one row's labelling events, for a label. */
export type RowLabelArguments = { number: number; label: string; run: RowsRun };

/** The arguments of a read of when a label was applied to a row, where the repository may be absent. */
export type LabeledEventTimesArguments = { repo?: string; number: number; label: string; run: RowsRun };

/** An `unlabeled` event: the label it removed, and when. */
export type UnlabeledEvent = { name: string; at: string };

/** A comment of a row, as the chairman's check reads it. */
export type RowCommentActivity = { author: string; at: string; body: string };

/** One of a row's own timeline events, projected to what the answer checks read. */
export type RowTimelineEvent = { event: string; label?: { name: string }; actor?: string; id?: number; created_at: string };

/** The arguments of a read of an incident item, by its reference. */
export type IncidentItemArguments = { ref: string; run: RowsRun };

/** The facts an incident item reads as: whether it is open, its labels and its body. */
export type IncidentItem = { open: boolean; labels: string[]; body: string };

/** A row's newest comment, as the board-truth guard reads it. */
export type RowNewestComment = { body: string; createdAt: string };

/** A row's state and its newest comment, as the board-truth guard reads them. */
export type RowStateAndNewestComment = { state: string; lastComment: RowNewestComment | null };

/** The arguments of a read of one page of a repository's listing, with the page size. */
export type RepositoryPageArguments = { repo: string; page: number; pageSize: number; run: RowsRun };

/** An item a wait names, as `gh api repos/<r>/issues/<n>` states it for the fields a wait reads (`merged_at` is on a pull request's issue record only). */
export type WaitRefRead = { state?: string; closed_at: string | null; updated_at: string | null; merged_at: string | null; labels?: string[] };

/** A row as the promotion reads it: its labels, state, body and blocked-by edges. */
export type RowForPromotion = { labels: string[]; state: string; body: string; blockedBy: { nodes?: { number?: number; state?: string }[] } };

/** The arguments of a read of whether a tag exists in a repository. */
export type TagExistsArguments = { repo: string; tag: string; run: RowsRun };

/** The arguments of a read of the newest comments of several rows in one call. */
export type NewestCommentsArguments = { repo: string; numbers: number[]; last: number; run: RowsRun };

/** The repository and the per-row fields a combined comments read asks of. */
export type CommentsQuery = { owner: string; name: string; fields: string[] };

/** The arguments of a read of the most recently closed rows. */
export type RecentlyClosedArguments = { limit: number; run: AimedRun };

/** One read that may throw, as a function of no arguments. */
export type ReadAttempt<T> = () => T;

/** The ordered closed rows the blocker backoff reads, as GitHub's connection returns them (`nodes`), or `null` when the answer carries none. */
export type RecentlyClosedNode = { number: number; closedAt: string | null; updatedAt: string | null };

/** One row of the combined read of comments, as GraphQL answers it under its alias. */
export type CommentedRowNode = { number?: number; comments?: { nodes?: RowCommentRead[] } };

/** GraphQL's answer to the combined read of comments. */
export type CommentedRowsAnswer = { errors?: unknown; data?: { repository?: Record<string, CommentedRowNode | null> } };
