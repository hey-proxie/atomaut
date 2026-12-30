/** Types of queue-seat. */

import type { WorkflowRun } from "../answer-shapes.types.ts";
import type { At, QueueSeat } from "../record-shapes.types.ts";

/** A pull request's place in the merge queue, the jump to its front, and the trunk's runs. */
export interface RowsQueueSeat {
  /**
   * One page of the trunk workflow's runs on `main`, newest first. Throws when the read is refused.
   * @param request the page to read
   * @param request.repo the repository, as `owner/name`
   * @param request.workflow the workflow's file name
   * @param request.page the page's number
   * @param request.perPage how many runs a page holds
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  trunkRunsPage(request: At<{ repo: string; workflow: string; page: number; perPage: number }>): WorkflowRun[];
  readQueueSeat(request: At<{ repo: string; number: string }>): QueueSeat;
  /**
   * The write: enqueues the pull request with node id `id` at the front of the merge queue, expecting its head to be `headOid`.
   * @param request the pull request to move
   * @param request.id the pull request's node id
   * @param request.headOid the commit the pull request's head is expected to be at
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  jumpToFront(request: At<{ id: string; headOid: string }>): void;
  /**
   * The command a person runs to take a pull request out of the merge queue by hand.
   * @param id the pull request's node id
   */
  dequeueByHandCommand(id: string): string;
}
