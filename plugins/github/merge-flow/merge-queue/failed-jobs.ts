import type { QueueFailureJob } from "../../../../src/plugins/contracts/code-host/merge-queue.types.ts";
import { hasNoOwnStep } from "../unstarted-jobs.ts";
import type { ListedQueueJob as ListedJob } from "../unstarted-jobs.types.ts";
import type { JobsRun, JobStep } from "./failed-jobs.types.ts";
import { PER_PAGE } from "./page-size.ts";

/** The conclusions of a run, a job and a step that are a failure: a timeout is one, and a skipped one is not. A cancelled JOB is one only where its run was ended for it ({@link isCancelledForFailure}). */
export const FAILED: ReadonlySet<unknown> = new Set(["failure", "timed_out"]);

/**
 * The step the toolchain's `end-run` action runs as (HEY-680). In a run ended at its first failure the job that failed cancels its own run, so GitHub reads it `cancelled`, as it reads the jobs the cancel stopped, and the run too.
 * What tells them apart is a failed step.
 */
const END_RUN_STEP = "/actions/end-run@";

/** How the annotation `end-run` writes before it cancels starts. The cancel can reach the runner before that step's result is recorded: the step then reads `cancelled`, and the annotation is the only mark. */
const ENDED_EARLY = "ENDED EARLY: ";

/**
 * The ids of the jobs in `text` that only their annotations can settle: cancelled, with no failed step, and an `end-run` step that was cancelled itself.
 * @param text the text `gh` printed for the run's jobs
 */
export function cutJobIdsIn(text: string): number[] {
  const cut = listedJobs(text).filter((job) => job.conclusion === "cancelled" && !hasFailedStep(job) && stepsOf(job).some((step) => step.conclusion === "cancelled" && isEndRunStep(step)));
  return cut.map((job) => Number(job.id));
}

/**
 * The `gh` arguments that read the annotations of job `jobId` of `repository`.
 * @param repository the repository, as owner/name
 * @param jobId the id of the job, which is its check run's too
 */
export const annotationsArguments = (repository: string, jobId: number): string[] => ["api", `repos/${repository}/check-runs/${jobId}/annotations`];

/** Whether the annotations in `text` hold what `end-run` writes before it ends a run. */
export function saysEnded(text: string): boolean {
  const annotations: unknown = JSON.parse(text);
  return Array.isArray(annotations) && annotations.some((annotation) => String(annotation?.message).startsWith(ENDED_EARLY));
}

/**
 * Whether the jobs in `text`, of a run that was cancelled, show that it was ended for one of them: a cancelled job that counts as failed, or a failed one that carries `end-run`, as one does beside a `must-finish` job. A failed job that shows neither, such as a `gate` judging a run somebody cancelled, does not.
 * @param text the text `gh` printed for the run's jobs
 * @param marked the ids of the cut jobs whose annotations say the run was ended for them
 */
export function wasEndedIn(text: string, marked: ReadonlySet<unknown>): boolean {
  return listedJobs(text).some((job) => isFailedJob(job, marked) && (job.conclusion === "cancelled" || stepsOf(job).some(isEndRunStep)));
}

/**
 * The `gh` arguments that read the jobs of run `runId` of `repository`.
 * @param repository the repository, as owner/name
 * @param runId the id of the run
 */
export const jobsArguments = (repository: string, runId: number): string[] => ["api", `repos/${repository}/actions/runs/${runId}/jobs?filter=latest&per_page=${PER_PAGE}`];

/**
 * The jobs of `run` that failed, with the step of each that failed, from the text `gh` printed for the run's jobs. THROWS for an answer that lists no jobs.
 * @param repository the repository, as owner/name
 * @param run the run whose jobs these are
 * @param run.id the id of the run
 * @param run.marked the ids of the cut jobs whose annotations say the run was ended for them ({@link cutJobIdsIn})
 * @param text the text `gh` printed for the run's jobs
 */
export function failedJobsIn(repository: string, { id, marked = new Set() }: JobsRun, text: string): QueueFailureJob[] {
  return listedJobs(text).filter((job) => isFailedJob(job, marked)).map((job) => {
    const unstarted = hasNoOwnStep(job) ? { unstarted: { cause: null } } : {};
    return { name: String(job.name), step: failingStepOf(job), detailsUrl: `https://github.com/${repository}/actions/runs/${id}/job/${String(job.id)}`, ...unstarted };
  });
}

/**
 * The step of a failed `job` that is named: its first failed one. `end-run`'s step only reports, so a step of the job's own is named before it: in a cancelled job, the one a time limit cut.
 * @param job the failed job
 */
function failingStepOf(job: ListedJob): string | null {
  const steps = stepsOf(job).filter((step) => typeof step.name === "string").toSorted((a, b) => Number(a.number) - Number(b.number));
  const own = steps.filter((step) => !isEndRunStep(step));
  const cut = job.conclusion === "cancelled" ? own.find((step) => step.conclusion === "cancelled") : undefined;
  const failing = own.find((step) => FAILED.has(step.conclusion)) ?? cut ?? steps.find((step) => FAILED.has(step.conclusion));
  return failing === undefined ? null : String(failing.name);
}

/** Whether `job` is one the board names as failed: it failed, or it is listed as cancelled and its run was ended for it, as its steps or `marked` show. PURE. */
function isFailedJob(job: ListedJob, marked: ReadonlySet<unknown>): boolean {
  return (FAILED.has(job.conclusion) || isCancelledForFailure(job, marked)) && typeof job.name === "string" && Number.isSafeInteger(job.id);
}

/** Whether `job` is listed as cancelled and its run was ended for it: a step of it failed, or its id is among `marked`. PURE. */
function isCancelledForFailure(job: ListedJob, marked: ReadonlySet<unknown>): boolean {
  return job.conclusion === "cancelled" && (hasFailedStep(job) || marked.has(job.id));
}

function hasFailedStep(job: ListedJob): boolean {
  return stepsOf(job).some((step) => FAILED.has(step.conclusion));
}

function isEndRunStep({ name }: JobStep): boolean {
  return typeof name === "string" && name.includes(END_RUN_STEP);
}

function stepsOf(job: ListedJob): readonly JobStep[] {
  return Array.isArray(job.steps) ? job.steps : [];
}

/** The jobs the answer `text` lists. THROWS for an answer that lists none. */
function listedJobs(text: string): ListedJob[] {
  const jobs: unknown = JSON.parse(text).jobs;
  if (!Array.isArray(jobs)) throw new TypeError("the jobs of a run did not answer");
  return jobs.filter(Boolean);
}
