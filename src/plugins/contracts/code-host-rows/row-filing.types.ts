/** Types of row-filing. */

import type { BoardMembershipItem } from "./answer-shapes.types.ts";
import type { CommentRead, KeyedComment, ReadGh, RowsRun, RowsTracker } from "./record-shapes.types.ts";

/** Filing, boarding, commenting on and closing rows. */
export interface RowsRowFiling {
  /**
   * The comments of row `row` made since `since` whose body starts with `marker`: one paginated REST read.
   * @param request the row whose comments are read
   * @param request.repo the repository, as `owner/name`
   * @param request.row the row's number
   * @param request.marker the text a comment's body starts with
   * @param request.since the time the comments must be made at or after
   * @param request.run the runner the call is made with
   */
  keyedCommentsOf(request: { repo: string; row: number; marker: string; since: string; run: RowsRun }): KeyedComment[];
  /**
   * Posts a comment on row `row`, with `body`.
   * @param request the comment to post
   * @param request.repo the repository, as `owner/name`
   * @param request.row the row's number
   * @param request.body the comment's text
   * @param request.run the runner the call is made with
   */
  postRowComment(request: { repo: string; row: number; body: string; run: RowsRun }): void;
  /**
   * Files a new row in `repo` with `labels` and answers its number; a create that prints no row URL is thrown.
   * @param request the row to file
   * @param request.repo the repository, as `owner/name`
   * @param request.title the row's title
   * @param request.labels the names of the labels to put on the row
   * @param request.body the row's body
   * @param request.run the runner the call is made with
   */
  createRow(request: { repo: string; title: string; labels: string[]; body: string; run: RowsRun }): number;
  /**
   * Replaces the body of comment `id` of `repo` (any comment of a row) with `body`. THROWS when the write is refused. From `approved-unqueued.ts` (the day's reading), `work-tick.ts` (the tick's record and its standing heartbeat comment) and `tracker-comment.ts` (a tracker comment's replacement).
   * @param request the comment to replace
   * @param request.repo the repository, as `owner/name`
   * @param request.id the comment's id
   * @param request.body the comment's new text
   * @param request.run the runner the call is made with
   */
  editComment(request: { repo: string; id: number; body: string; run: RowsRun }): void;

  /**
   * Boards a filed row: the card (only when the issue is not on the board at all), its Status, then its labels last.
   * @param request the row to board
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.owner the owner of the project board
   * @param request.projectNumber the number of the project board
   * @param request.status the Status option to set
   * @param request.labels the names of the labels to put on the row
   * @param request.run the runner the call is made with
   */
  boardFiledRow(request: { repo: string; number: number; owner: string; projectNumber: number; status: string; labels: string[]; run: RowsRun }): void;

  briefChairmanOnPull(request: { repo: string; number: number; label: string; body: string; run: RowsRun }): void;

  closeRowWithComment(request: { row: number; repo: string; comment: string; run: RowsRun }): void;

  /**
   * Every comment of `repo` made at or after `since`, or `null` for "could not ask". `run` returns what `gh api --paginate --slurp` printed, parsed.
   * @param request the comments to read
   * @param request.repo the repository, as `owner/name`
   * @param request.since the time the comments must be made at or after
   * @param request.run the runner that returns the parsed answer
   */
  commentsSince(request: { repo: string; since: number; run: (arguments_: string[]) => unknown[] | null }): CommentRead[] | null;

  commentOnIssue(request: { repo: string; issue: number | string; body: string; run: RowsRun }): void;

  ensureTriageLabel(request: { repo: string; label: string; description: string; run: RowsRun }): void;

  isIssueOnBoard(issueNumber: number, options: { read: ReadGh; tracker?: RowsTracker }): boolean;
  boardItemOf(issueNumber: number, read: ReadGh, tracker: RowsTracker): BoardMembershipItem | undefined;
}
