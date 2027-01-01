import type { QueueFailure, QueueFailureJob } from "../../../../src/plugins/contracts/code-host/merge-queue.types.ts";
import type { AsyncGh, Gh } from "../../index.types.ts";
import { isCutShort, withCauses } from "../unstarted-jobs.ts";
import type { RunJobs } from "../unstarted-jobs.types.ts";
import { annotationsArguments, cutJobIdsIn, FAILED, failedJobsIn, jobsArguments, saysEnded, wasEndedIn } from "./failed-jobs.ts";
import { groupOf } from "./group-address.ts";
import { PER_PAGE } from "./page-size.ts";
import type { GroupRun, ReadRun } from "./queue-failure.types.ts";

/**
 * The failing `merge_group` run behind the removal of the pull request at `url` from the merge group at `groupCommit`: the commit is the `head_sha` of that group's runs, so the
 * run is found exactly and not by time. Every run of the group that failed or was cancelled is read, and the failing jobs of them all are listed under the first; a cancelled run counts only where it was ended for a job of it, at its first failure (HEY-680). Null for "could not ask": an address that is no pull request, a commit that is no commit, no run for it, a refused read and an answer of another shape.
 * The removals are read in `pulls/pull-feedback/queue.ts`; this read is made only when the board is about to answer one, since it takes at least two REST reads.
 * @param url the address of the pull request that was removed
 * @param groupCommit the commit of the merge group it was removed from
 * @param gh runs a `gh` call and returns its text
 */
export function readQueueFailure(url: string, groupCommit: string, gh: Gh): QueueFailure | null {
  const repository = groupOf(url, groupCommit);
  if (repository === null) return null;
  return failureOfGroup(repository, groupCommit, gh);
}

/**
 * The failure of the merge group at `groupCommit` of `repository`, read with `gh`, or null when any of its reads is refused or answers in another shape.
 * @param repository the repository, as owner/name
 * @param groupCommit the commit of the merge group
 * @param gh runs a `gh` call and returns its text
 */
function failureOfGroup(repository: string, groupCommit: string, gh: Gh): QueueFailure | null {
  try {
    const runs = groupRunsIn(gh(groupRunsArguments(repository, groupCommit)));
    return failureOfRuns(repository, runs, gh);
  } catch {
    return null;
  }
}

/**
 * The failure behind `runs` of `repository`, reading the jobs of every run that could hold one with `gh`, or null when `runs` is null.
 * @param repository the repository, as owner/name
 * @param runs the runs of the merge group, or null when they could not be read
 * @param gh runs a `gh` call and returns its text
 */
function failureOfRuns(repository: string, runs: GroupRun[] | null, gh: Gh): QueueFailure | null {
  if (runs === null) return null;
  const read = runs.filter(canHoldFailure).map((run) => readRun(repository, run, gh));
  return failureOfRead(runs, read);
}

/**
 * The failed jobs of `run` of `repository`, read with `gh`.
 * @param repository the repository, as owner/name
 * @param run the run of the merge group
 * @param gh runs a `gh` call and returns its text
 */
function readRun(repository: string, run: GroupRun, gh: Gh): ReadRun {
  const text = gh(jobsArguments(repository, run.id));
  const marked = new Set(cutJobIdsIn(text).filter((jobId) => saysEnded(gh(annotationsArguments(repository, jobId)))));
  const jobs = failedJobsIn(repository, { id: run.id, marked }, text);
  return { run, isPartOfFailure: isPartOfFailure(run, text, marked), jobs, cut: isCutShort(text) };
}

/** Whether a job of a run of this `conclusion` can have failed: the run did, or it was cancelled, which is how a run ended at its first failure concludes. */
const canHoldFailure = ({ conclusion }: GroupRun): boolean => FAILED.has(conclusion) || conclusion === "cancelled";

/** Whether what `text` lists of `run`, with the `marked` jobs, is part of the failure: a run that was only cancelled, by the queue or a person, is not. */
const isPartOfFailure = (run: GroupRun, text: string, marked: ReadonlySet<unknown>): boolean => FAILED.has(run.conclusion) || wasEndedIn(text, marked);

/** The failure the runs `read` make, listed under the first that counts, or under the first of `runs` when none does. */
function failureOfRead(runs: readonly GroupRun[], read: readonly ReadRun[]): QueueFailure {
  const counted = read.filter((each) => each.isPartOfFailure);
  const first = counted[0]?.run ?? runs[0];
  return { runId: first.id, runUrl: first.html_url, jobs: jobsOfRuns(counted) };
}

/** The failed jobs of every run `read`. When one run's list was cut short, no job is said to be unstarted: what it left out could be a real failure. */
function jobsOfRuns(read: readonly RunJobs[]): QueueFailureJob[] {
  const jobs = read.flatMap((run) => run.jobs);
  return read.some((run) => run.cut) ? jobs.map(unmarked) : jobs;
}

const unmarked = ({ name, step, detailsUrl }: QueueFailureJob): QueueFailureJob => ({ name, step, detailsUrl });

/**
 * The `gh` arguments that read the runs of the merge group at `groupCommit` of `repository`.
 * @param repository the repository, as owner/name
 * @param groupCommit the commit of the merge group
 */
const groupRunsArguments = (repository: string, groupCommit: string): string[] => ["api", `repos/${repository}/actions/runs?event=merge_group&head_sha=${groupCommit}&per_page=${PER_PAGE}`];

/**
 * Whether `runs` is a list of at least one run that names its id and its page.
 * @param runs the parsed runs of a merge group, of any shape
 */
const isRunList = (runs: unknown): runs is GroupRun[] =>
  Array.isArray(runs) && runs.length > 0 && runs.every((run) => Number.isSafeInteger(run?.id) && typeof run.html_url === "string");

/**
 * The runs of a merge group as the first answer gives them, or null when they are not a list of at least one run.
 * @param text the text `gh` printed for the group's runs
 */
function groupRunsIn(text: string): GroupRun[] | null {
  const runs: unknown = JSON.parse(text).workflow_runs;
  return isRunList(runs) ? runs : null;
}

/**
 * {@link readQueueFailure} without holding the process still: the same reads in the same order, one run's jobs at a time.
 * @param url the address of the pull request that was removed
 * @param groupCommit the commit of the merge group it was removed from
 * @param gh runs a `gh` call and resolves to its text
 */
export async function readQueueFailureAsync(url: string, groupCommit: string, gh: AsyncGh): Promise<QueueFailure | null> {
  const repository = groupOf(url, groupCommit);
  if (repository === null) return null;
  return failureOfGroupAsync(repository, groupCommit, gh);
}

/**
 * {@link failureOfGroup} without holding the process still: `repository`, `groupCommit` and `gh` as there.
 * @param repository the repository, as owner/name
 * @param groupCommit the commit of the merge group
 * @param gh runs a `gh` call and resolves to its text
 */
async function failureOfGroupAsync(repository: string, groupCommit: string, gh: AsyncGh): Promise<QueueFailure | null> {
  try {
    const runs = groupRunsIn(await gh(groupRunsArguments(repository, groupCommit)));
    return await failureOfRunsAsync(repository, runs, gh);
  } catch {
    return null;
  }
}

/**
 * {@link failureOfRuns} without holding the process still: `repository`, `runs` and `gh` as there, one run's jobs at a time.
 * @param repository the repository, as owner/name
 * @param runs the runs of the merge group, or null when they could not be read
 * @param gh runs a `gh` call and resolves to its text
 */
async function failureOfRunsAsync(repository: string, runs: GroupRun[] | null, gh: AsyncGh): Promise<QueueFailure | null> {
  if (runs === null) return null;
  const read: ReadRun[] = [];
  const candidates = runs.filter(canHoldFailure);
  for (const run of candidates) read.push(await readRunAsync(repository, run, gh));
  return failureOfRead(runs, read);
}

/**
 * The failed jobs of `run` of `repository`, read with `gh`. Only a run that failed has the causes of its unstarted jobs asked: in a cancelled one, a job with no step is one the cancel stopped.
 * @param repository the repository, as owner/name
 * @param run the run of the merge group
 * @param gh runs a `gh` call and resolves to its text
 */
async function readRunAsync(repository: string, run: GroupRun, gh: AsyncGh): Promise<ReadRun> {
  const text = await gh(jobsArguments(repository, run.id));
  const marked = new Set<number>();
  for (const jobId of cutJobIdsIn(text)) {
    if (saysEnded(await gh(annotationsArguments(repository, jobId)))) marked.add(jobId);
  }
  const cut = isCutShort(text);
  const listed = failedJobsIn(repository, { id: run.id, marked }, text);
  const jobs = cut || !FAILED.has(run.conclusion) ? listed : await withCauses(listed, text, { repository, runId: run.id, gh });
  return { run, isPartOfFailure: isPartOfFailure(run, text, marked), jobs, cut };
}
