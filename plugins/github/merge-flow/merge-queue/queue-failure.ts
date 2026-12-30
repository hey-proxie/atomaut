import type { QueueFailure, QueueFailureJob } from "../../../../src/plugins/contracts/code-host/merge-queue.types.ts";
import type { AsyncGh, Gh } from "../../index.types.ts";
import { isCutShort, withCauses } from "../unstarted-jobs.ts";
import type { AnnotatedRun, RunJobs } from "../unstarted-jobs.types.ts";
import { FAILED, failedJobsIn, jobsArguments } from "./failed-jobs.ts";
import { groupOf } from "./group-address.ts";
import { PER_PAGE } from "./page-size.ts";
import type { GroupRun } from "./queue-failure.types.ts";

/**
 * The failing `merge_group` run behind the removal of the pull request at `url` from the merge group at `groupCommit`: the commit is the `head_sha` of that group's runs, so the
 * run is found exactly and not by time. Every run of the group that failed is read, and the failing jobs of them all are listed under the first. Null for "could not ask": an address that is no pull request, a commit that is no commit, no run for it, a refused read and an answer of another shape.
 * The removals are read in `pulls/pull-feedback/queue.ts`; this read is made only when the board is about to answer one, since it takes two REST reads.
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
 * The failure behind `runs` of `repository`, reading the jobs of every failed run with `gh`, or null when `runs` is null.
 * @param repository the repository, as owner/name
 * @param runs the runs of the merge group, or null when they could not be read
 * @param gh runs a `gh` call and returns its text
 */
function failureOfRuns(repository: string, runs: GroupRun[] | null, gh: Gh): QueueFailure | null {
  if (runs === null) return null;
  const failed = runs.filter((run) => FAILED.has(run.conclusion));
  const first = failed[0] ?? runs[0];
  const read = failed.map((run) => {
    const text = gh(jobsArguments(repository, run.id));
    return { jobs: failedJobsIn(repository, run, text), cut: isCutShort(text) };
  });
  return { runId: first.id, runUrl: first.html_url, jobs: jobsOfRuns(read) };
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
  const failed = runs.filter((run) => FAILED.has(run.conclusion));
  const first = failed[0] ?? runs[0];
  const read: RunJobs[] = [];
  for (const run of failed) read.push(await jobsWithCauses({ repository, runId: run.id, gh }));
  return { runId: first.id, runUrl: first.html_url, jobs: jobsOfRuns(read) };
}

/** The failed jobs of the run `asked` names, with the causes of those that never started, unless its list was cut short. */
async function jobsWithCauses(asked: AnnotatedRun): Promise<RunJobs> {
  const { repository, runId, gh } = asked;
  const text = await gh(jobsArguments(repository, runId));
  const cut = isCutShort(text);
  const listed = failedJobsIn(repository, { id: runId }, text);
  return { jobs: cut ? listed : await withCauses(listed, text, asked), cut };
}
