/** Types of approval-reads. */

import type { ApprovalFacts, ApprovalReview, RestReview, RowsRun, TestsFirstFacts } from "./record-shapes.types.ts";

/** The reviews and approvals of pull requests, and what tests-first reads of them. */
export interface RowsApprovalReads {
  latestApprovals(reviews: ApprovalReview[]): ApprovalReview[];
  /**
   * What `approvalHeadReasons` needs for pull request `number` of `repo`, or `null` for "could not ask": never "covered", never "no approvals".
   * @param pull the pull request to read
   * @param pull.repo the repository, as `owner/name`
   * @param pull.number the pull request's number
   * @param pull.head the commit the pull request's head is at
   * @param run the runner the read is made with, when the caller keeps its own
   */
  approvalFactsOf(pull: { repo: string; number: number; head: string }, run?: RowsRun): ApprovalFacts | null;
  reviewsOf(request: { repo: string; number: number; run: RowsRun }): RestReview[];
  /**
   * The most recently updated `window` merged pull requests of `repo`, each with its approving reviews and merge-queue entries, in one GraphQL read.
   * @param request the window to read
   * @param request.repo the repository, as `owner/name`
   * @param request.window how many merged pull requests to read
   * @param request.run the runner the call is made with
   */
  mergedWindowOf(request: { repo: string; window: number; run: RowsRun }): unknown;
  /**
   * The open pull requests of `repo` with the JSON fields `fields` names (`approved-unqueued-reads.ts`'s `openPullsOf`).
   * @param request the pull requests to read
   * @param request.repo the repository, as `owner/name`
   * @param request.fields the JSON fields to ask for
   * @param request.run the runner the call is made with
   */
  openPullFieldsOf(request: { repo: string; fields: string; run: RowsRun }): unknown;

  /**
   * The facts for PR `number` of `repo` closing `rows`, or `undefined` when no row names a test file. Throws when a read is refused or an answer does not parse.
   * @param request the pull request and the rows it closes
   * @param request.repo the repository, as `owner/name`
   * @param request.number the pull request's number
   * @param request.head the commit the pull request's head is at
   * @param request.author the login of the pull request's author, or `null` when unknown
   * @param request.rows the rows the pull request closes
   * @param request.pathsOf reads the test-file paths out of a row's body
   * @param request.isApproval says whether a review's body is an approval with the line
   * @param run the runner the reads are made with, when the caller keeps its own
   */
  testsFirstReadsOf(request: {
    repo: string; number: number; head: string; author: string | null; rows: { repo: string; number: number }[];
    pathsOf: (rowBody: string) => string[]; isApproval: (reviewBody: string) => boolean;
  }, run?: RowsRun): TestsFirstFacts | undefined;
}
