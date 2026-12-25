/**
 * module: how long a job usually takes (HEY-278, code host contract 4.17) -- the durations of the job of the same name in the newest successful runs of its workflow, which the board compares a running check with
 *
 * ABOUT 23 CALLS: the job for its name, its run for its workflow, one page of the workflow's successful runs, and the jobs of each. The caller asks only about a check that is late already, and keeps the answer.
 */
import { jobOfDetails } from "../checks/check-runs.ts";
import type { AsyncGh } from "../index.types.ts";

/** How many of the workflow's newest successful runs are read. */
export const RUNS_READ = 20;

/** The most jobs GitHub answers in one page, which is all that is read of a run. */
const JOBS_PER_PAGE = 100;

/** A job of a run, as far as its duration is read from it. */
type Job = Readonly<{ name?: unknown; conclusion?: unknown; started_at?: unknown; completed_at?: unknown }>;

/** A read of the Actions API of one repository: the answer to a path under `repos/<owner>/<name>/actions/`. */
type ActionsRead = (path: string) => Promise<any>;

/**
 * The durations, in milliseconds and newest first, of the job named as the one at `detailsUrl` is, in the newest {@link RUNS_READ} successful runs of the same workflow, read through `gh`, or null for "could not ask": an address that names no
 * job, a refused read and an answer of another shape. A run in which the job was skipped, or that has no job of the name, gives none, so the list may be shorter than the runs read.
 */
export async function readUsualDurations(detailsUrl: string, gh: AsyncGh): Promise<readonly number[] | null> {
  const job = jobOfDetails(detailsUrl);
  try {
    return job === null ? null : await durationsLike(job, async (path) => JSON.parse(await gh(["api", `repos/${job.repo}/actions/${path}`])));
  } catch {
    return null;
  }
}

/** The durations of the jobs named as `job` is in the newest successful runs of its workflow, through `read`. THROWS what a read throws, and for an answer of another shape. */
async function durationsLike(job: Readonly<{ runId: number; jobId: number }>, read: ActionsRead): Promise<readonly number[]> {
  const { name } = await read(`jobs/${job.jobId}`);
  const { workflow_id: workflow } = await read(`runs/${job.runId}`);
  if (typeof name !== "string" || !Number.isInteger(workflow)) throw new Error("the job names no workflow");
  const { workflow_runs: runs } = await read(`workflows/${workflow}/runs?status=success&per_page=${RUNS_READ}`);
  const durations: number[] = [];
  for (const { id } of runs) durations.push(...durationsIn((await read(`runs/${id}/jobs?per_page=${JOBS_PER_PAGE}`)).jobs, name));
  return durations;
}

/** How long each successful job called `name` among `jobs` took, in milliseconds. PURE. */
function durationsIn(jobs: readonly Job[], name: string): number[] {
  return jobs.filter((job) => job.name === name && job.conclusion === "success")
    .map((job) => Date.parse(String(job.completed_at)) - Date.parse(String(job.started_at)))
    .filter((ms) => Number.isFinite(ms) && ms >= 0);
}
