/** Types of armed-state. */

import type { ArmedNode, At, OpenPullNode, QueueEjection } from "../record-shapes.types.ts";

/** Whether a pull request is armed, merged or ejected from the merge queue, asked of one or of every open one. */
export interface RowsArmedState {
  /**
   * The `gh` arguments that ask whether one pull request is armed (`approved-unqueued.ts` runs them through its own `run`).
   * @param pr the pull request to ask about
   * @param pr.number the pull request's number
   * @param pr.repo the repository, as `owner/name`
   */
  armedQueryArgs(pr: { number: string | number; repo: string }): string[];
  /** PURE. Is the pull request armed, given the armed query's node: merged, auto-merging, or sitting in the merge queue?
   * @param node the armed query's node for the pull request
   */
  armedFromApi(node: ArmedNode | null): boolean;
  /** PURE. Which of the three armed states it is in, or `null` when nobody has armed it.
   * @param node the armed query's node for the pull request
   */
  armedReason(node: ArmedNode | null): string | null;
  /**
   * The armed query's node for one pull request. Throws when the read is refused.
   * @param request the pull request to read
   * @param request.number the pull request's number
   * @param request.repo the repository, as `owner/name`
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  armedNodeOf(request: At<{ number: string | number; repo: string }>): ArmedNode | null;
  /**
   * Why the pull request needs no arm, or `null` when nobody has armed it. Throws when the read is refused.
   * @param request the pull request to read
   * @param request.number the pull request's number
   * @param request.repo the repository, as `owner/name`
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  armedReasonOf(request: At<{ number: string; repo: string }>): string | null;
  /**
   * The `gh` arguments that ask for a pull request's merge-queue history.
   * @param pr the pull request to ask about
   * @param pr.number the pull request's number
   * @param pr.repo the repository, as `owner/name`
   */
  ejectionQueryArgs(pr: { number: string | number; repo: string }): string[];
  /**
   * PURE. Was the pull request ejected from the queue for failed checks with its head unmoved since? `null` is "the answer carried no history", never "not ejected".
   * @param pr the pull request's merge-queue facts, as the query answered them
   * @param pr.mergeQueueEntry the pull request's merge-queue entry, if it has one
   * @param pr.timelineItems the pull request's timeline events
   * @param pr.headRefOid the commit the pull request's head is at
   * @param pr.holdEvents the events of a person's hold on the pull request
   */
  queueEjectionOf(pr: { mergeQueueEntry?: unknown; timelineItems?: { nodes?: unknown }; headRefOid?: unknown; holdEvents?: { nodes?: unknown } } | null): QueueEjection | null;
  /**
   * The merge queue's history of one pull request: `null` when the answer carries none. Throws when the read is refused.
   * @param request the pull request to read
   * @param request.number the pull request's number
   * @param request.repo the repository, as `owner/name`
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  readQueueEjection(request: At<{ number: string | number; repo: string }>): QueueEjection | null;

  /**
   * The `gh` arguments that list the open pull requests against `main` with the armed rule's fields.
   * @param repository the repository, as `owner/name`
   */
  openPullRequestsQueryArgs(repository: string): string[];
  /**
   * Those pull requests as nodes. Throws when the read is refused.
   * @param request the repository to read
   * @param request.repo the repository, as `owner/name`
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  readOpenPullNodes(request: At<{ repo: string }>): OpenPullNode[];
  isMergedPull(request: At<{ repo: string; number: string }>): boolean;
  isArmedPull(request: At<{ repo: string; number: string }>): boolean;
}
