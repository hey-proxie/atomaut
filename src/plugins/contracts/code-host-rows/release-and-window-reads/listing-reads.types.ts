/** Types of listing-reads. */

import type { LabelledRowBrief, ListedRow, NamingPull } from "../answer-shapes.types.ts";
import type { RowsRun } from "../record-shapes.types.ts";

/** The lists of repositories, rows and pull requests, and whether a repository takes issues. */
export interface RowsListingReads {
  /**
   * The repositories a team reaches, one per line: `<owner/name>` and the five permission flags (admin, maintain, push, triage, pull), tab-separated; every page.
   * @param request the team to read
   * @param request.org the organization the team belongs to
   * @param request.team the team's slug
   * @param request.run the runner the read is made with
   */
  teamRepositoriesTextOf(request: { org: string; team: string; run: RowsRun }): string;
  /**
   * The newest `limit` open rows of `repo` with their number and labels.
   * @param request the rows to read
   * @param request.repo the repository, as `owner/name`
   * @param request.limit how many rows to read at most
   * @param request.run the runner the read is made with
   */
  openRowLabelsOf(request: { repo: string; limit: number; run: RowsRun }): LabelledRowBrief[];
  /**
   * The newest `limit` open pull requests of `repo` with number, body, branch and labels.
   * @param request the pull requests to read
   * @param request.repo the repository, as `owner/name`
   * @param request.limit how many pull requests to read at most
   * @param request.run the runner the read is made with
   */
  openPullsNamingRowsOf(request: { repo: string; limit: number; run: RowsRun }): NamingPull[];
  /**
   * Whether `repo` has issues enabled.
   * @param request the repository to read
   * @param request.repo the repository, as `owner/name`
   * @param request.run the runner the read is made with
   */
  hasIssuesEnabled(request: { repo: string; run: RowsRun }): boolean;
  /**
   * The newest `limit` rows of `repo` in `state` with the JSON fields `fields` names.
   * @param request the rows to read
   * @param request.repo the repository, as `owner/name`
   * @param request.state whether open or closed rows are read
   * @param request.limit how many rows to read at most
   * @param request.fields the JSON fields to list
   * @param request.run the runner the read is made with
   */
  rowsListedIn(request: { repo: string; state: "open" | "closed"; limit: number; fields: string; run: RowsRun }): ListedRow[];
  /**
   * The newest `limit` pull requests of `repo` in `state` with the JSON fields `fields` names.
   * @param request the pull requests to read
   * @param request.repo the repository, as `owner/name`
   * @param request.state whether open or merged pull requests are read
   * @param request.limit how many pull requests to read at most
   * @param request.fields the JSON fields to list
   * @param request.run the runner the read is made with
   */
  pullsListedIn(request: { repo: string; state: "open" | "merged"; limit: number; fields: string; run: RowsRun }): ListedRow[];
}
