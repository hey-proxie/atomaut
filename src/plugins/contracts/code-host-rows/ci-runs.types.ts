/** Types of ci-runs. */

import type { WorkflowRun } from "./answer-shapes.types.ts";
import type { CiJob, RedRun, RowsRun } from "./record-shapes.types.ts";

/** The checks, workflow runs, jobs and logs of a head, and the rerun of a failed one. */
export interface RowsCiRuns {
  headOfChange(repository: string, number: string | number, run: RowsRun): string;
  checkRunsOfHead(repository: string, head: string, run: RowsRun): { checks: CiJob[]; total: number };
  /**
   * The runs of a workflow on the default branch for one event filter, as the host's answer carries them.
   * @param repository the repository, as `owner/name`
   * @param runs which runs to list
   * @param runs.workflow the workflow's file name
   * @param runs.eventFilter the `event=<name>` filter the runs are asked for
   * @param run the runner the read is made with
   */
  workflowRunsOf(repository: string, runs: { workflow: string; eventFilter: string }, run: RowsRun): WorkflowRun[];
  jobsOfRun(repository: string, runId: string | number, run: RowsRun): CiJob[];
  failedLogOfRun(repository: string, runId: string | number, run: RowsRun): string;
  /**
   * `OPEN` or `CLOSED` (upper-cased), or `""` for an answer that carries no state.
   * @param repository the repository, as `owner/name`
   * @param number the row's or pull request's number
   * @param run the runner the read is made with
   */
  stateOfRow(repository: string, number: string | number, run: RowsRun): string;
  /**
   * The run the red check of a pull request belongs to, or `null` when the head has moved or no Actions job is red.
   * @param repository the repository, as `owner/name`
   * @param head the pull request at the head the caller read
   * @param head.number the pull request's number
   * @param head.head8 the first eight characters of that head commit
   * @param run the runner the reads are made with
   */
  redRunOfHead(repository: string, head: { number: string | number; head8: string }, run: RowsRun): RedRun | null;
  rerunFailedJobsOf(repository: string, runId: string | number, run: RowsRun): void;

  jobLogOf(repository: string, jobId: number, run: RowsRun): string;
}
