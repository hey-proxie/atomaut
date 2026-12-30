import type { QueueFailureJob } from "../../../../src/plugins/contracts/code-host/merge-queue.types.ts";
import { hasNoOwnStep } from "../unstarted-jobs.ts";
import type { JobsRun, JobStep } from "./failed-jobs.types.ts";
import { PER_PAGE } from "./page-size.ts";

/** The conclusions of a run, a job and a step that are a failure: a timeout is one, and a cancelled or skipped job is not. */
export const FAILED: ReadonlySet<unknown> = new Set(["failure", "timed_out"]);

/**
 * The `gh` arguments that read the jobs of run `runId` of `repository`.
 * @param repository the repository, as owner/name
 * @param runId the id of the run
 */
export const jobsArguments = (repository: string, runId: number): string[] => ["api", `repos/${repository}/actions/runs/${runId}/jobs?filter=latest&per_page=${PER_PAGE}`];

/**
 * The jobs of `run` that failed, with the first step of each that failed, from the text `gh` printed for the run's jobs. THROWS for an answer that lists no jobs.
 * @param repository the repository, as owner/name
 * @param run the run whose jobs these are
 * @param run.id the id of the run
 * @param text the text `gh` printed for the run's jobs
 */
export function failedJobsIn(repository: string, run: JobsRun, text: string): QueueFailureJob[] {
  const jobs: unknown = JSON.parse(text).jobs;
  if (!Array.isArray(jobs)) throw new TypeError("the jobs of a run did not answer");
  return jobs.filter((job) => FAILED.has(job?.conclusion) && typeof job.name === "string" && Number.isSafeInteger(job.id)).map((job) => {
    const steps: JobStep[] = Array.isArray(job.steps) ? job.steps : [];
    const failing = steps.filter((step) => FAILED.has(step.conclusion) && typeof step.name === "string").toSorted((a, b) => Number(a.number) - Number(b.number))[0];
    const unstarted = hasNoOwnStep(job) ? { unstarted: { cause: null } } : {};
    return { name: job.name, step: failing === undefined ? null : String(failing.name), detailsUrl: `https://github.com/${repository}/actions/runs/${run.id}/job/${job.id}`, ...unstarted };
  });
}
