/** Types of row-history. */

import type { RowCommentRead } from "../answer-shapes.types.ts";
import type { RowsRun } from "../record-shapes.types.ts";

/** A row's events and comments, as the gate and the answer checks read them. */
export interface RowsRowHistory {
  /**
   * The `unlabeled` events of a row: which label, and when.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  unlabeledEventsOf(request: { repo: string; number: number; run: RowsRun }): { name: string; at: string }[];
  /**
   * When `label` was applied to a row (ISO times, oldest first); `repo` absent is the repository the call is aimed at.
   * @param request the label and the row to read
   * @param request.repo the repository, as `owner/name`, when not the one the call is aimed at
   * @param request.number the row's number
   * @param request.label the label's name
   * @param request.run the runner the read is made with
   */
  labeledEventTimesOf(request: { repo?: string; number: number; label: string; run: RowsRun }): string[];
  /**
   * The login that applied `label` LAST, or `null` when no event shows one.
   * @param request the label and the row to read
   * @param request.number the row's number
   * @param request.label the label's name
   * @param request.run the runner the read is made with
   */
  newestLabellerOf(request: { number: number; label: string; run: RowsRun }): string | null;
  /**
   * A row's comments as the chairman's check reads them: author, time, and the first 200 characters.
   * @param request the row to read
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  commentActivityOf(request: { number: number; run: RowsRun }): { author: string; at: string; body: string }[];
  /**
   * A row's `labeled`, `unlabeled` and `commented` events, projected to what the answer checks read.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  rowTimelineOf(request: { repo: string; number: number; run: RowsRun }): { event: string; label?: { name: string }; actor?: string; id?: number; created_at: string }[];
  /**
   * The last `last` comments of each named row in ONE call, or `null` when the call was refused or its answer is not whole. Never throws.
   * @param request the rows to read
   * @param request.repo the repository, as `owner/name`
   * @param request.numbers the numbers of the rows to read
   * @param request.last how many of each row's newest comments to read
   * @param request.run the runner the read is made with
   */
  newestCommentsOf(request: { repo: string; numbers: number[]; last: number; run: RowsRun }): Map<number, RowCommentRead[]> | null;
  /**
   * A row's state and its NEWEST comment, or `null` when the row could not be read whole. Never throws.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  rowStateAndNewestComment(request: { repo: string; number: number; run: RowsRun }): { state: string; lastComment: { body: string; createdAt: string } | null } | null;
}
