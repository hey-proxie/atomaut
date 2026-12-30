/** Types of sweep-reads. */

import type { At, SweepFacts } from "../record-shapes.types.ts";

/** What the merge-queue sweep and the outside home of arming read of a pull request. */
export interface RowsSweepReads {
  readSweepFacts(request: At<{ repo: string; number: string }>): SweepFacts;
  /**
   * Whether the head is in a fork, or `null` when that could not be read.
   * @param request the pull request to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the pull request's number
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  isCrossRepositoryPull(request: At<{ repo: string; number: string }>): boolean | null;
  /**
   * The open pull requests with the fields the outside home of arming decides on. Throws when the read is refused.
   * @param request the pull requests to read
   * @param request.repo the repository, as `owner/name`
   * @param request.limit how many pull requests to read at most
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  readOutsideArmListed(request: At<{ repo: string; limit: number }>): unknown;
}
