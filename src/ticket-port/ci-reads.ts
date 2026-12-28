import { delegates } from "../plugins/rows.ts";
export type { CiJob, RedRun } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";

export const { headOfChange, checkRunsOfHead, workflowRunsOf, jobsOfRun, failedLogOfRun, stateOfRow, redRunOfHead, rerunFailedJobsOf } = delegates("headOfChange", "checkRunsOfHead", "workflowRunsOf", "jobsOfRun", "failedLogOfRun", "stateOfRow", "redRunOfHead", "rerunFailedJobsOf");

export { isRollUpCheck } from "../ci/newest-check-run.ts";
