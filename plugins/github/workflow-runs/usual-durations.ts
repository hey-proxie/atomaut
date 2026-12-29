/**
 * module: how long a job has taken at its longest (HEY-278, HEY-548; code host contract 4.17) -- the durations of the job of the same name in the longest of the newest successful runs of its workflow, which the board compares a running check with
 *
 * THE LONGEST RUNS FIRST. A workflow that runs only what a change reaches has mostly short runs, so the newest few often hold no full one. The successful runs are listed once and their jobs are read longest run first, until no run left can hold a longer job: a job cannot outlast its run. A run's time is counted from its creation, so a run attempted again is not timed shorter than a job kept from an earlier attempt.
 * The caller asks only about a check that is late already, and keeps the answer.
 */
import { jobOfDetails } from "../checks/check-runs.ts";
import type { AsyncGh } from "../index.types.ts";
import type { ActionsRead, Job, JobAddress, JobsListing, ListedRun, NamedJob, RunOfWorkflow, RunsListing, TimedRun } from "./usual-durations.types.ts";

/** How many of the workflow's newest successful runs are listed, which is the most GitHub answers in one page. */
export const RUNS_LISTED = 100;

/** The durations that are read before a short run ends the reading: the fewest the board judges a check by. */
const DURATIONS_WANTED = 5;

/** The most jobs GitHub answers in one page, which is all that is read of a run. */
const JOBS_PER_PAGE = 100;

/**
 * The durations, in milliseconds and in no promised order, of the job named as the one at `detailsUrl` is, in the longest of the newest {@link RUNS_LISTED} successful runs of the same workflow, read through `gh`, or null for "could not ask": an
 * address that names no job, a refused read and an answer of another shape. The longest of them is the longest of all those runs. A run in which the job was skipped, or that has no job of the name, gives none.
 */
export async function readUsualDurations(detailsUrl: string, gh: AsyncGh): Promise<readonly number[] | null> {
  const job = jobOfDetails(detailsUrl);
  try {
    return job === null ? null : await durationsLike(job, async (path) => JSON.parse(await gh(["api", `repos/${job.repo}/actions/${path}`])));
  } catch {
    return null;
  }
}

/** The durations of the jobs named as `job` is in the longest successful runs of its workflow, through `read`. THROWS what a read throws, and for an answer of another shape. */
async function durationsLike(job: JobAddress, read: ActionsRead): Promise<readonly number[]> {
  const { name } = await read<NamedJob>(`jobs/${job.jobId}`);
  const { workflow_id: workflow } = await read<RunOfWorkflow>(`runs/${job.runId}`);
  if (typeof name !== "string" || !Number.isSafeInteger(workflow)) throw new TypeError("the job names no workflow");
  const { workflow_runs: runs } = await read<RunsListing>(`workflows/${workflow}/runs?status=success&per_page=${RUNS_LISTED}`);
  return durationsOf(longestFirst(runs), name, read);
}

/** The durations of the jobs called `name` in `runs`, which are read in turn through `read` until no run left can hold a longer one. THROWS what a read throws. */
async function durationsOf(runs: readonly TimedRun[], name: string, read: ActionsRead): Promise<readonly number[]> {
  const durations: number[] = [];
  for (const { id, ms } of runs) {
    if (durations.length >= DURATIONS_WANTED && ms <= Math.max(...durations)) break;
    durations.push(...(await durationsOfRun(id, name, read)));
  }
  return durations;
}

/** The durations of the jobs called `name` in the run `id`, asked through `read`. THROWS what the read throws. */
async function durationsOfRun(id: unknown, name: string, read: ActionsRead): Promise<number[]> {
  const page = await read<JobsListing>(`runs/${id}/jobs?per_page=${JOBS_PER_PAGE}`);
  return durationsIn(page.jobs, name);
}

/** `runs` with how long each took as a whole, the longest first. THROWS for a run that does not say when it began and ended. PURE. */
function longestFirst(runs: readonly ListedRun[]): TimedRun[] {
  return runs.map((run) => {
    const ms = Date.parse(String(run.updated_at)) - Date.parse(String(run.created_at));
    if (!Number.isFinite(ms)) throw new TypeError("a run does not say how long it took");
    return { id: run.id, ms };
  }).toSorted((a, b) => b.ms - a.ms);
}

/** How long each successful job called `name` among `jobs` took, in milliseconds. PURE. */
function durationsIn(jobs: readonly Job[], name: string): number[] {
  return jobs.filter((job) => job.name === name && job.conclusion === "success")
    .map((job) => Date.parse(String(job.completed_at)) - Date.parse(String(job.started_at)))
    .filter((ms) => Number.isFinite(ms) && ms >= 0);
}
