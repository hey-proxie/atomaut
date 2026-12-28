import type { CiJob } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** Which workflow runs a read lists: the workflow's file name and the `event=<name>` filter. */
export type WorkflowRunsSelection = { workflow: string; eventFilter: string };

/** A change's number and the first eight characters of the head commit the caller read. */
export type ChangeHead = { number: string | number; head8: string };

/** A page of a commit's check runs: the checks read, and how many exist. */
export type CheckRunPage = { checks: CiJob[]; total: number };
