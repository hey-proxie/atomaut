import type { WorkflowRun } from "../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import type { CiJob } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** Which workflow runs a read lists: the workflow's file name and the `event=<name>` filter. */
export type WorkflowRunsSelection = { workflow: string; eventFilter: string };

/** A change's number and the first eight characters of the head commit the caller read. */
export type ChangeHead = { number: string | number; head8: string };

/** A page of a commit's check runs: the checks read, and how many exist. */
export type CheckRunPage = { checks: CiJob[]; total: number };

/** A list of a workflow's runs, as REST answers it. */
export type RunListBody = { workflow_runs?: WorkflowRun[] };

/** A list of a run's jobs, as REST answers it. */
export type JobListBody = { jobs?: CiJob[] };

/** A row as far as its state. */
export type RowStateBody = { state?: unknown };

/** A pull request as far as the commit of its head. */
export type ChangeBody = { head?: { sha?: unknown } };

/** A list of a commit's check runs, as REST answers it. */
export type CheckRunListBody = { check_runs?: CiJob[]; total_count?: unknown };
