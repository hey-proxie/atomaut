/** Types of arming. */

import type { Pool as PoolReading } from "../../../../gh/api-pool.types.ts";
import type { ArmingPullRead, ArmMergeSeams, At, RowsRun } from "../record-shapes.types.ts";

/** What arming a pull request reads and writes: the blockers and labels of rows, the pull request's thread and state, and the arm. */
export interface RowsArming {
  /**
   * PURE. The numbers of a row's open blockers from its blocked-by edges, or `null` for a list that cannot be trusted whole.
   * @param row the row whose blocked-by edges are read
   * @param row.blockedBy the row's blocked-by connection, as GitHub gives it
   */
  openBlockersOf(row: { blockedBy?: { nodes?: unknown; totalCount?: unknown } } | null): number[] | null;
  /**
   * The open blockers of one row, or `null` for a list that cannot be trusted whole. Throws when the read is refused.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  openBlockersOfRow(request: At<{ repo: string; number: number }>): number[] | null;
  /**
   * The labels of one row. Throws when the read is refused.
   * @param request the row to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the row's number
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  labelsOfRow(request: At<{ repo: string; number: number }>): string[];
  /**
   * The bodies of the comments already on a pull request. Throws when the read is refused or the answer carries no list.
   * @param request the pull request to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the pull request's number
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  readPullComments(request: At<{ repo: string; number: string | number }>): { body: string }[];
  commentOnPull(request: At<{ repo: string; number: string | number; body: string }>): void;
  addLabelsToPull(request: At<{ repo: string; number: string; labels: readonly string[] }>): void;
  /**
   * The labels, body, state and author `arm-pr` decides on. Throws when the read is refused.
   * @param request the pull request to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the pull request's number
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  readPullForArming(request: At<{ repo: string; number: string }>): ArmingPullRead;
  /**
   * The state of a pull request (`OPEN`, `MERGED`, `CLOSED`), or `null` for an answer that carries none. Throws when the read is refused.
   * @param request the pull request to read
   * @param request.repo the repository, as `owner/name`
   * @param request.number the pull request's number
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  pullStateOf(request: At<{ repo: string; number: string }>): string | null;
  /**
   * The write: requests auto-merge (merge commit). Its success is not the evidence that it took. Throws when refused.
   * @param request the pull request to arm
   * @param request.repo the repository, as `owner/name`
   * @param request.number the pull request's number
   * @param request.run the runner the call is made with, when the caller keeps its own
   */
  armPullAuto(request: At<{ repo: string; number: string | number }>): void;
  /** Why a pull request in `state` has nothing left to arm, or `null` when it is open or its state is unknown. */
  settledReason(state: string | null): string | null;
  /**
   * Arms the merge, and when GitHub refuses, asks whether the pull request settled or was armed meanwhile before believing the refusal. `armed: false` carries why nothing was left to arm. Throws a refusal
   * that nothing explains. This is the procedure `CodeHost.armMerge` is built on.
   * @param request the pull request to arm
   * @param request.number the pull request's number
   * @param request.repo the repository, as `owner/name`
   * @param request.run the runner the call is made with, when the caller keeps its own
   * @param seams the sleep, the attempts, the interval and the error reporting of the arm, each optional
   */
  armMergeOf(request: At<{ number: string; repo: string }>, seams?: ArmMergeSeams): { armed: boolean; reason: string };
  /**
   * The GraphQL pool as the arming credential reads it, or `null` when the answer carries no headers. Never throws.
   * @param run the runner the read is made with, when the caller keeps its own
   */
  graphqlPoolOf(run?: RowsRun): PoolReading | null;
}
