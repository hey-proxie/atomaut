/** Types of board-and-workflow-reads. */

import type { IssuePageAnswer, ListedRun, RoadmapNode } from "../answer-shapes.types.ts";
import type { RowsRun } from "../record-shapes.types.ts";

/** The pages of issues and of the project's items, the Roadmap facts and a workflow's runs. */
export interface RowsBoardAndWorkflowReads {
  /**
   * One page of the repository's issues, from the cursor `after` or the first: GraphQL's response, whose shape is the caller's to check.
   * @param request the page to read
   * @param request.repo the repository, as `owner/name`
   * @param request.after the cursor the page begins after, or `null` for the first page
   * @param request.run the runner the read is made with
   */
  issuePageOf(request: { repo: string; after: string | null; run: RowsRun }): IssuePageAnswer;
  /**
   * One page of the project's items, from the cursor or the first, as the text GitHub answered. The failed process's stdout carries GraphQL's own error.
   * @param request the page to read
   * @param request.owner the owner of the project
   * @param request.number the project's number
   * @param request.cursor the cursor the page begins after, or `null` for the first page
   * @param request.run the runner the read is made with
   */
  boardItemsPageOf(request: { owner: string; number: number; cursor: string | null; run: RowsRun }): string;
  /**
   * One issue's item on the project, and the project itself, as the text GitHub answered.
   * @param request the issue to read
   * @param request.owner the owner of the project
   * @param request.repo the repository, as `owner/name`
   * @param request.project the project's number
   * @param request.issue the issue's number
   * @param request.run the runner the read is made with
   */
  touchedItemTextOf(request: { owner: string; repo: string; project: number; issue: number; run: RowsRun }): string;
  /**
   * The `Roadmap` facts of the rows `numbers`, ONE aliased request: the response's `data.repository`, an object keyed `r<number>`. THROWS also when it has no repository.
   * @param request the rows to read
   * @param request.repo the repository, as `owner/name`
   * @param request.numbers the numbers of the rows to read
   * @param request.run the runner the read is made with
   */
  roadmapFactsOf(request: { repo: string; numbers: readonly number[]; run: RowsRun }): Record<string, RoadmapNode>;
  /**
   * The newest `limit` runs of a workflow with the JSON fields `fields` names.
   * @param request the runs to read
   * @param request.repo the repository, as `owner/name`
   * @param request.workflow the workflow's file name
   * @param request.fields the JSON fields to list
   * @param request.limit how many runs to read at most
   * @param request.run the runner the read is made with
   */
  workflowRunListOf(request: { repo: string; workflow: string; fields: string; limit: number; run: RowsRun }): ListedRun[];
  /**
   * When a workflow was first registered, or `null` when GitHub gave none.
   * @param request the workflow to read
   * @param request.repo the repository, as `owner/name`
   * @param request.workflow the workflow's file name
   * @param request.run the runner the read is made with
   */
  workflowCreatedAtOf(request: { repo: string; workflow: string; run: RowsRun }): string | null;
}
