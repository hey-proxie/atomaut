import { present } from "./present.ts";
import type { WorkflowJob, WorkflowStep } from "./workflow-file.types.ts";

/** The script of `step`, which must have one. */
export const runOf = (step: WorkflowStep | undefined): string => present(step?.run, "the script of a step of a workflow");

/** The jobs `job` waits for, which must name some. */
export const needsOf = (job: WorkflowJob): string[] => present(job.needs, "the jobs a job of a workflow needs");
