/** Types of window-activity-reads. */

import type { IssueSince, LabeledEventRecord, OrgComment } from "../answer-shapes.types.ts";
import type { RowsRun } from "../record-shapes.types.ts";

/** What happened in a window of time: the rows touched, the issues, the comments and a row's labeled events. */
export interface RowsWindowActivityReads {
  /**
   * Every row of `repo` (pull requests left out) updated since `since`, one JSON object per line: `{ number, state, createdAt, closedAt, labels }`; paged, not capped.
   * @param request the rows to read
   * @param request.repo the repository, as `owner/name`
   * @param request.since the time the rows must be updated at or after
   * @param request.run the runner the read is made with
   */
  windowRowsTextOf(request: { repo: string; since: string; run: RowsRun }): string;
  /**
   * How many comments of row `issue` since `since` open with `title`, summed over the pages.
   * @param request the comments to count
   * @param request.repo the repository, as `owner/name`
   * @param request.issue the row's number
   * @param request.since the time the comments must be made at or after
   * @param request.title the text the comments open with
   * @param request.run the runner the read is made with
   */
  editionCommentCountOf(request: { repo: string; issue: string; since: string; title: string; run: RowsRun }): number;
  /**
   * The bodies of the comments on row `number` of `repo`.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  commentBodiesOfIssue(request: { repo: string; number: string | number; run: RowsRun }): string[];
  /**
   * The login that posted comment `id` of `repo`.
   * @param request the comment to read
   * @param request.repo the repository, as `owner/name`
   * @param request.id the comment's id
   * @param request.run the runner the read is made with
   */
  commentAuthorOf(request: { repo: string; id: string; run: RowsRun }): string;
  /**
   * The ids of the comments of row `row` since `since` that open with `heading`, one per line.
   * @param request the comments to read
   * @param request.repo the repository, as `owner/name`
   * @param request.row the row's number
   * @param request.since the time the comments must be made at or after
   * @param request.heading the text the comments open with
   * @param request.run the runner the read is made with
   */
  headedCommentIdsText(request: { repo: string; row: string; since: string; heading: string; run: RowsRun }): string;
  /**
   * Every comment of `repo` since `since` by a login that starts with `loginPrefix`: `{ number, author: { login }, body, createdAt, url }`.
   * @param request the comments to read
   * @param request.repo the repository, as `owner/name`
   * @param request.since the time the comments must be made at or after
   * @param request.loginPrefix the text the commenter's login starts with
   * @param request.run the runner the read is made with
   */
  orgCommentsSinceOf(request: { repo: string; since: string; loginPrefix: string; run: RowsRun }): OrgComment[];
  /**
   * Every issue of `repo` (pull requests left out) updated since `since`: `{ number, state, author, createdAt, text }`, the text being the title and the body.
   * @param request the issues to read
   * @param request.repo the repository, as `owner/name`
   * @param request.since the time the issues must be updated at or after
   * @param request.run the runner the read is made with
   */
  issuesSinceOf(request: { repo: string; since: string; run: RowsRun }): IssueSince[];
  /**
   * The `labeled` events of row `number`: `{ number, label, actor, createdAt }`.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  labeledEventsOfRow(request: { repo: string; number: number; run: RowsRun }): LabeledEventRecord[];
}
