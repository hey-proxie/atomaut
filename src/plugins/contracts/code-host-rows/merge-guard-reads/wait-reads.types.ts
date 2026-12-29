/** Types of wait-reads. */

import type { AimedRun, RowsRun } from "../record-shapes.types.ts";

/** What a wait, a promotion and the milestone clock read of rows, incidents, pull requests and tags. */
export interface RowsWaitReads {
  /**
   * An item a wait names, as GitHub states it for the fields a wait reads.
   * @param request the item to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the item's number
   * @param request.run the runner the read is made with
   */
  waitRefOf(request: { repo: string; number: number; run: RowsRun }): { state?: string; closed_at: string | null; updated_at: string | null; merged_at: string | null; labels?: string[] };
  /**
   * The incident item `ref` (`#889` or `owner/repo#889`) names.
   * @param request the incident to read
   * @param request.ref the incident's reference
   * @param request.run the runner the read is made with
   */
  incidentItemOf(request: { ref: string; run: RowsRun }): { open: boolean; labels: string[]; body: string };
  rowBodyOf(request: { number: number; run: RowsRun }): string;
  /**
   * The facts a `Ready-when-unblocked` promotion decides on.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the read is made with
   */
  rowForPromotion(request: { repo: string; number: number; run: RowsRun }): { labels: string[]; state: string; body: string; blockedBy: { nodes?: { number?: number; state?: string }[] } };
  /**
   * One page of the tracker's issue events, newest first, as the milestone clock reads them (GitHub's parse: the gate refuses what is not a list).
   * @param request the page to read
   * @param request.repo the repository, as `owner/name`
   * @param request.page the page's number
   * @param request.pageSize how many events a page holds
   * @param request.run the runner the read is made with
   */
  issueEventsPage(request: { repo: string; page: number; pageSize: number; run: RowsRun }): unknown;
  /**
   * One page of `repo`'s closed pull requests, most recently updated first, as the milestone clock reads them.
   * @param request the page to read
   * @param request.repo the repository, as `owner/name`
   * @param request.page the page's number
   * @param request.pageSize how many pull requests a page holds
   * @param request.run the runner the read is made with
   */
  closedPullsPage(request: { repo: string; page: number; pageSize: number; run: RowsRun }): unknown;
  /**
   * Whether a tag exists on `repo`, or `null` when the read failed. Never throws.
   * @param request the tag to look for
   * @param request.repo the repository, as `owner/name`
   * @param request.tag the tag's name
   * @param request.run the runner the read is made with
   */
  tagExistsOn(request: { repo: string; tag: string; run: RowsRun }): boolean | null;
  /**
   * The `limit` most recently updated closed rows, under the tick's refusal memory, or `null` when the answer carries none.
   * @param request the rows to read
   * @param request.limit how many rows to read at most
   * @param request.run the runner the read is made with
   */
  recentlyClosedRowsOf(request: { limit: number; run: AimedRun }): { number: number; closedAt: string | null; updatedAt: string | null }[] | null;
}
