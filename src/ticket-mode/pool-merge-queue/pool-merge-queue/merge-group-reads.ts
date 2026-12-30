// @ts-check
/** Reads the merge group's run behind a removal: the runs, the jobs a round is about and each job's log. */
import { isRollUpCheck } from "../../../ci/newest-check-run.ts";
import type { CiRun } from "../../../plugins/contracts/code-host.ts";
import type { QueueFailure, QueueFailureJob } from "../../../plugins/contracts/code-host/merge-queue.types.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { messageOf } from "../../pool/pool-state.ts";
import { infrastructureCause, readCheck, registryCause } from "../../pool-checks/pool-checks.ts";
import type { FailedRead, ReadJob } from "../../pr-state-machine/merge-queue-types.types.ts";
import { readRemovalFailure } from "../../queue-returns/asks.ts";
import { readAnswered, readMissed } from "../../repeated-reads/board-reads.ts";
import { stackMergeRequestOf } from "../../stacked-pulls/stack-merge.ts";
import { canAskArmBot } from "./machine-pull.ts";
import type { ReadFailureStep, RunAsked } from "./merge-group-reads.types.ts";

/** The step of a job that GitHub runs to bring a runner up: a job that failed there never ran the code. */
const SET_UP_JOB = "Set up job";

/**
 * Why a job's log shows the infrastructure and not the code failing: what any red check shows, and the package registry (A11-295).
 * @param log the text of the job's log
 */
const queueCause = (log: string): string | null => infrastructureCause(log) ?? registryCause(log);

/**
 * The runs a rerun of a merge group's jobs waits on, or null when the pull request's address names no repository to ask.
 * @param context the pool's context, with its code host
 * @param url the address of the pull request
 * @param ids the ids of the runs to read
 */
export async function readRuns(context: PoolContext, url: string, ids: readonly number[]): Promise<(CiRun | null)[] | null> {
  const repository = stackMergeRequestOf(url)?.repo;
  if (repository === undefined) return null;
  const runs: (CiRun | null)[] = [];
  for (const id of ids) runs.push(await readRun(context, repository, id));
  return runs;
}

/**
 * One read of a run, or null when the host would not say: a throw is a refusal, never an answer.
 * @param context the pool's context, with its code host
 * @param repository the repository the run is in
 * @param id the id of the run
 */
async function readRun(context: PoolContext, repository: string, id: number): Promise<CiRun | null> {
  const key = `merge-run ${repository} ${id}`;
  try {
    return await answeredRun(context, { repository, id }, key);
  } catch (error) {
    readMissed(context, { key, service: "github", words: `the run ${id} of ${repository} could not be read: ${messageOf(error)}`, undone: "the workflow runs the merge queue waits for are not read" });
    return null;
  }
}

/** The run `id` of `repository`, or null when the host has no such read; the read counted under `key` answered. It asks the code host of `context`. */
async function answeredRun(context: PoolContext, { repository, id }: RunAsked, key: string): Promise<CiRun | null> {
  const run = await context.codeHost.readCiRun?.(repository, id);
  readAnswered(context, key);
  return run ?? null;
}

/**
 * The run behind a removal, and the log of each job a round is about.
 * @param context the pool's context, with its code host
 * @param url the address of the pull request
 * @param step the read-failure step, with the removal and its counts
 * @param step.removal the removal the run is behind
 * @param step.count the removals for failed checks at the head
 * @param step.prior the record of the round the board made before, if any
 * @param step.read the run behind the removal, when it was read already
 */
export async function readFailed(context: PoolContext, url: string, { removal, count, prior, read }: ReadFailureStep): Promise<FailedRead> {
  const failure = read === undefined ? await readRemovalFailure(context, url, removal) : read.failure;
  const jobs: ReadJob[] = [];
  const failedJobs = failure === null ? [] : jobsToAnswer(failure);
  for (const job of failedJobs) jobs.push(await readJob(context, job));
  return { removal, count, prior, failure, jobs };
}

/**
 * The jobs a round is about: a roll-up `gate` among them reports other jobs' results and names no cause, so the jobs behind it are named in its place. PURE.
 * @param failure the failing run and its jobs
 */
export function jobsToAnswer(failure: QueueFailure): readonly QueueFailureJob[] {
  const behind = failure.jobs.filter(({ name }) => !isRollUpCheck(name));
  return behind.length > 0 ? behind : failure.jobs;
}

/**
 * One failing job of the merge group with its log read, and its cause: a job GitHub could not start (contract 5.14) is answered by that mark, and no log of it is read; a job that failed while the runner was set up never ran the code, whatever its log says. A code host that cannot ask the arm bot has nothing to do for such a removal that a round
 * would not do better, so it keeps the causes it knew before A11-295 (a lost runner, a rate limit, a server error, a network error) and a registry error or a failed setup is the code's, as it was.
 * @param context the pool's context, with its code host
 * @param job the failing job of the merge group
 */
async function readJob(context: PoolContext, job: QueueFailureJob): Promise<ReadJob> {
  if (job.unstarted !== undefined) return { job, check: { name: job.name, detailsUrl: job.detailsUrl, lines: [], refusals: [], readable: true, infrastructure: "GitHub could not start it" } };
  const isWidened = canAskArmBot(context);
  const check = await readCheck(context, { name: job.name, detailsUrl: job.detailsUrl }, isWidened ? queueCause : infrastructureCause);
  return { job, check: isWidened && check.infrastructure === null && job.step === SET_UP_JOB ? { ...check, infrastructure: "the runner could not set the job up" } : check };
}
