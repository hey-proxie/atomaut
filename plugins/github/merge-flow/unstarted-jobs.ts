// @ts-check
/**
 * The jobs of a merge group GitHub could not start (contract 5.14, HEY-545): one that ended before its first own step, because an action could not be downloaded, the runner was lost during set-up, or no runner took it.
 * THE STEPS DECIDE, AND THE ANNOTATIONS GIVE THE WORDS: no job log is read.
 */
import type { QueueFailureJob } from "../../../src/plugins/contracts/code-host/merge-queue.types.ts";
import { NOT_ACQUIRED } from "../workflow-runs/unacquired-jobs.ts";
import type { AnnotatedRun, JobAnnotation, JobsAnswer, ListedQueueJob } from "./unstarted-jobs.types.ts";

/** The steps GitHub adds to a job: every other step is the job's own. */
const GITHUB_STEPS: ReadonlySet<unknown> = new Set(["Set up job", "Complete job"]);

/** The most of an annotation the cause keeps. */
const CAUSE_MAX = 160;

/** Whether a step of a job ran, by its `conclusion` and `status`: it was not skipped, and it ended or is under way. PURE. */
const hasRun = ({ conclusion, status }: NonNullable<ListedQueueJob["steps"]>[number]): boolean =>
  conclusion !== "skipped" && (Boolean(conclusion) || status === "in_progress");

/** Whether `job` lists its `steps` and none of its own ran. A job whose steps are not listed at all is not said to be one. PURE. */
export const hasNoOwnStep = ({ steps }: ListedQueueJob): boolean => Array.isArray(steps) && steps.every((step) => GITHUB_STEPS.has(step.name) || !hasRun(step));

/** Whether the answer in `text` lists fewer jobs than its run has, so that what it leaves out could be a real failure. PURE. */
export function isCutShort(text: string): boolean {
  const { total_count: total, jobs } = JSON.parse(text);
  return typeof total === "number" && Array.isArray(jobs) && total > jobs.length;
}

/**
 * `failed`, the failed jobs of a run, each unstarted one with GitHub's own words for why, and the cancelled jobs of `text` that no runner took added to them: without those, the roll-up job would be the only one and read as a real failure.
 * @param failed the failed jobs of the run, as `failedJobsIn` marked them
 * @param text the text `gh` printed for the run's jobs
 * @param run the run, and the `gh` its annotations are read with
 */
export async function withCauses(failed: readonly QueueFailureJob[], text: string, run: AnnotatedRun): Promise<QueueFailureJob[]> {
  const said: QueueFailureJob[] = [];
  for (const job of failed) said.push(await withCause(job, run));
  return [...said, ...(await unacquiredIn(text, run))];
}

/** `job` with the words of its annotations, read for `run`, when it never started. */
async function withCause(job: QueueFailureJob, run: AnnotatedRun): Promise<QueueFailureJob> {
  if (job.unstarted === undefined) return job;
  const annotations = await annotationsOf(run, jobIdOf(job.detailsUrl));
  return { ...job, unstarted: { cause: causeOf(annotations) } };
}

const jobIdOf = (detailsUrl: string): number => Number(detailsUrl.slice(detailsUrl.lastIndexOf("/") + 1));

/** The jobs of `text` that ended cancelled with no step, and whose annotations, read for `run`, say no runner took them. Any other cancelled job is not a failed one: a matrix cancels its siblings. */
async function unacquiredIn(text: string, run: AnnotatedRun): Promise<QueueFailureJob[]> {
  const { jobs } = JSON.parse(text) as JobsAnswer;
  const cancelled = jobs.filter(isCancelledWithNoStep);
  const found: QueueFailureJob[] = [];
  for (const job of cancelled) found.push(...(await unacquiredJob(job, run)));
  return found;
}

/** The job `id`, called `name`, as a failed one when its annotations, read for `run`, say no runner took it; else nothing. */
async function unacquiredJob({ id, name }: ListedQueueJob, run: AnnotatedRun): Promise<QueueFailureJob[]> {
  const annotations = await annotationsOf(run, id as number);
  if (annotations.every(({ message }) => !NOT_ACQUIRED.test(String(message)))) return [];
  const detailsUrl = `https://github.com/${run.repository}/actions/runs/${run.runId}/job/${id as number}`;
  return [{ name: String(name), step: null, detailsUrl, unstarted: { cause: causeOf(annotations) } }];
}

const isCancelledWithNoStep = ({ id, name, conclusion, steps }: ListedQueueJob): boolean =>
  conclusion === "cancelled" && Array.isArray(steps) && steps.length === 0 && typeof name === "string" && Number.isSafeInteger(id);

/** The annotations of job `jobId` of `repository`, read with `gh`; none when they cannot be read: the job is then unstarted with no cause. */
async function annotationsOf({ repository, gh }: AnnotatedRun, jobId: number): Promise<readonly JobAnnotation[]> {
  try {
    const annotations: unknown = JSON.parse(await gh(["api", `repos/${repository}/check-runs/${jobId}/annotations`]));
    return Array.isArray(annotations) ? annotations : [];
  } catch {
    return [];
  }
}

/** The first failure among `annotations`, on one line and cut at {@link CAUSE_MAX} characters, or null when there is none. PURE. */
function causeOf(annotations: readonly JobAnnotation[]): string | null {
  const message = annotations.find((each) => each.annotation_level === "failure")?.message;
  const line = typeof message === "string" ? message.replaceAll(/\s+/g, " ").trim() : "";
  if (line === "") return null;
  return line.length > CAUSE_MAX ? `${line.slice(0, CAUSE_MAX - 1)}…` : line;
}
