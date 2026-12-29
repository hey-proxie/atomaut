import type { QueueFailure, QueueFailureJob } from "../../../src/plugins/contracts/code-host/merge-queue.types.ts";
import type { AsyncGh, FailedCall, Gh } from "../index.types.ts";
import { pullOf } from "../pulls/pull-feedback.ts";
import type { ArmState, AsyncHoldChange, ChangeAddress, GroupRun, HoldChange, JobsRun, JobStep } from "./merge-queue.types.ts";
import { hasNoOwnStep, isCutShort, withCauses } from "./unstarted-jobs.ts";
import type { AnnotatedRun, RunJobs } from "./unstarted-jobs.types.ts";

/** The label the board puts on a pull request it holds back from the arm bot: every arm bot in the org skips a pull request with a label that starts `hold:` (core's `HOLD_PREFIX`). */
export const HOLD_LABEL = "hold:board";

/** GitHub refuses a label description over this many characters (HTTP 422), so the hold label could not be made while the text was longer. */
export const LABEL_DESCRIPTION_MAX = 100;

export const HOLD_DESCRIPTION = "Held by the board: a round is due, a person holds it, or the queue removed it 3 times.";
const HOLD_COLOR = "d93f0b";

/** The conclusions of a run, a job and a step that are a failure: a timeout is one, and a cancelled or skipped job is not. */
export const FAILED: ReadonlySet<unknown> = new Set(["failure", "timed_out"]);

/** What GitHub's REST answer for a label that is not there says. */
const NOT_THERE = /HTTP 404|Not Found|does not exist/i;

/** The most runs and jobs one read takes: a merge group runs a handful of workflows. */
const PER_PAGE = 100;

/**
 * The `gh` arguments that read the jobs of run `runId` of `repository`.
 * @param repository the repository, as owner/name
 * @param runId the id of the run
 */
export const jobsArguments = (repository: string, runId: number): string[] => ["api", `repos/${repository}/actions/runs/${runId}/jobs?filter=latest&per_page=${PER_PAGE}`];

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
 * The failing `merge_group` run behind the removal of the pull request at `url` from the merge group at `groupCommit`: the commit is the `head_sha` of that group's runs, so the
 * run is found exactly and not by time. Every run of the group that failed is read, and the failing jobs of them all are listed under the first. Null for "could not ask": an address that is no pull request, a commit that is no commit, no run for it, a refused read and an answer of another shape.
 * The removals are read in `pulls/pull-feedback.ts`; this read is made only when the board is about to answer one, since it takes two REST reads.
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
 * The runs of a merge group as the first answer gives them, or null when they are not a list of at least one run.
 * @param text the text `gh` printed for the group's runs
 */
function groupRunsIn(text: string): GroupRun[] | null {
  const runs: unknown = JSON.parse(text).workflow_runs;
  return isRunList(runs) ? runs : null;
}

/**
 * The pull request's repository (`owner/name`) when `url` is a pull request and `groupCommit` a commit, else null: the read is not asked.
 * @param url the address of the pull request
 * @param groupCommit the commit of the merge group
 */
function groupOf(url: string, groupCommit: string): string | null {
  const pull = pullOf(url);
  return pull === null || !/^[0-9a-f]{40}$/i.test(groupCommit) ? null : `${pull.owner}/${pull.repo}`;
}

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

/**
 * The head the merge group at `groupCommit` was built from: its second parent, the pull request's commit that was merged in. Null for an address that is no pull request, a commit that is no commit, a refused read and a commit with one parent.
 * @param url the address of the pull request that was removed
 * @param groupCommit the commit of the merge group it was removed from
 * @param gh runs a `gh` call and resolves to its text
 */
export async function readQueuedHead(url: string, groupCommit: string, gh: AsyncGh): Promise<string | null> {
  const repository = groupOf(url, groupCommit);
  return repository === null ? null : secondParentOf(repository, groupCommit, gh);
}

/**
 * The second parent of `commit` of `repository`, read with `gh`, or null when the read is refused or the commit has one parent.
 * @param repository the repository, as `owner/name`
 * @param commit the commit whose second parent is read
 * @param gh runs a `gh` call and resolves to its text
 */
async function secondParentOf(repository: string, commit: string, gh: AsyncGh): Promise<string | null> {
  try {
    const head: unknown = JSON.parse(await gh(["api", `repos/${repository}/commits/${commit}`])).parents?.[1]?.sha;
    return typeof head === "string" ? head : null;
  } catch {
    return null;
  }
}

/**
 * The `gh` arguments that read the labels of pull request `number` of `repository`.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 */
const labelsArguments = (repository: string, number: number): string[] => ["api", `repos/${repository}/issues/${number}/labels?per_page=${PER_PAGE}`];

/**
 * The `gh` arguments that take the hold label off pull request `number` of `repository`.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 */
const liftArguments = (repository: string, number: number): string[] => ["api", "-X", "DELETE", `repos/${repository}/issues/${number}/labels/${encodeURIComponent(HOLD_LABEL)}`];

/**
 * The `gh` arguments that make the hold label, which `--force` leaves as it is but for its description.
 * @param repository the repository, as owner/name
 */
const makeLabelArguments = (repository: string): string[] => ["label", "create", HOLD_LABEL, "--force", "--description", HOLD_DESCRIPTION, "--color", HOLD_COLOR, "-R", repository];
/**
 * The `gh` arguments that put the hold label on pull request `number` of `repository`.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 */
const putLabelArguments = (repository: string, number: number): string[] => ["api", "-X", "POST", `repos/${repository}/issues/${number}/labels`, "-f", `labels[]=${HOLD_LABEL}`];

const isHeld = (labels: readonly string[]): boolean => labels.includes(HOLD_LABEL);
const isLifted = (labels: readonly string[]): boolean => !labels.includes(HOLD_LABEL);

/**
 * The label names a pull request has, as `gh` reads them back.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 * @param gh runs a `gh` call and returns its text
 */
const labelsOf = (repository: string, number: number, gh: Gh): string[] => labelNamesIn(gh(labelsArguments(repository, number)));
/**
 * {@link labelsOf} without holding the process still.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 * @param gh runs a `gh` call and resolves to its text
 */
const labelsOfAsync = async (repository: string, number: number, gh: AsyncGh): Promise<string[]> => labelNamesIn(await gh(labelsArguments(repository, number)));

/**
 * Holds the pull request at `url` from merging: puts {@link HOLD_LABEL} on it, then turns auto-merge off, then takes it out of the merge queue, and reads all three back. The label goes first so that no arm bot arms it in between.
 * True when all three are as asked. `gh` runs each call. THROWS, in GitHub's own first line, for an address that is no pull request and for a call GitHub refuses.
 * It writes, so it is made only when the board is about to hold, not with the watch's reads.
 * @param url the address of the pull request to hold
 * @param gh runs a `gh` call and returns its text
 */
export function isPullRequestHeld(url: string, gh: Gh): boolean {
  const { repository, number } = changeOf(url);
  try {
    return isHoldConfirmed(repository, number, gh);
  } catch (error) {
    throw new Error(firstLine(error), { cause: error });
  }
}

/**
 * The writes of a hold of pull request `number` of `repository`, then its read back, each run by `gh`.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 * @param gh runs a `gh` call and returns its text
 */
function isHoldConfirmed(repository: string, number: number, gh: Gh): boolean {
  placeHold(repository, number, gh);
  const armedBefore = armStateIn(gh(armStateArguments(repository, number)));
  for (const call of disarmCalls(repository, number, armedBefore)) gh(call);
  const labels = labelNamesIn(gh(labelsArguments(repository, number)));
  const state = armStateIn(gh(armStateArguments(repository, number)));
  return isHeld(labels) && isDisarmed(state);
}

const ARM_STATE_QUERY = "query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){id autoMergeRequest{enabledAt} mergeQueueEntry{state}}}}";
const DEQUEUE_MUTATION = "mutation($id:ID!){dequeuePullRequest(input:{id:$id}){mergeQueueEntry{state}}}";

const armStateArguments = (repository: string, number: number): string[] => {
  const [owner, name] = repository.split("/", 2);
  return ["api", "graphql", "-f", `query=${ARM_STATE_QUERY}`, "-f", `o=${owner}`, "-f", `r=${name}`, "-F", `n=${number}`, "--jq", ".data.repository.pullRequest"];
};

/**
 * The arm state in the `text` that `gh` printed. THROWS when the answer is not a pull request.
 * @param text the text `gh` printed for the pull request
 */
function armStateIn(text: string): ArmState {
  const state = JSON.parse(text) as ArmState | null;
  if (typeof state?.id !== "string") throw new TypeError("the pull request did not say whether it is armed");
  return state;
}

const isDisarmed = ({ autoMergeRequest, mergeQueueEntry }: ArmState): boolean => !autoMergeRequest && !mergeQueueEntry;

/**
 * The calls that turn off, on pull request `number` of `repository` with node `id`, what is on: its `autoMergeRequest` and its `mergeQueueEntry`.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 * @param state the arm state of the pull request
 * @param state.id the pull request's node id
 * @param state.autoMergeRequest set while auto-merge is on
 * @param state.mergeQueueEntry set while the pull request is in the merge queue
 */
const disarmCalls = (repository: string, number: number, { id, autoMergeRequest, mergeQueueEntry }: ArmState): string[][] => [
  ...(autoMergeRequest ? [["pr", "merge", String(number), "--disable-auto", "--repo", repository]] : []),
  ...(mergeQueueEntry ? [["api", "graphql", "-f", `query=${DEQUEUE_MUTATION}`, "-f", `id=${id}`]] : []),
];

/**
 * The repository (`owner/name`) and number of the pull request at `url`. THROWS for an address that is no pull request.
 * @param url the address of the pull request
 */
function changeOf(url: string): ChangeAddress {
  const pull = pullOf(url);
  if (pull === null) throw new Error(`${url} is not a GitHub pull request address`);
  return { repository: `${pull.owner}/${pull.repo}`, number: pull.number };
}

/**
 * The names of the labels in the text `gh` printed. THROWS when the answer is not a list.
 * @param text the text `gh` printed for the labels
 */
function labelNamesIn(text: string): string[] {
  const labels: unknown = JSON.parse(text);
  if (!Array.isArray(labels)) throw new TypeError("the labels of the pull request did not answer");
  return labels.map((label) => String(label?.name));
}

/**
 * The first line `gh` printed that says something, with the command `execFileSync`-style messages begin with left out.
 * @param error the error a `gh` call threw
 */
function firstLine(error: unknown): string {
  const { stderr } = error as FailedCall;
  const text = typeof stderr === "string" && stderr.trim() !== "" ? stderr : String((error as Error)?.message ?? error);
  return text.split("\n").map((line) => line.trim()).find((line) => line !== "" && !line.startsWith("Command failed:")) ?? "GitHub refused the request";
}

/**
 * Puts the hold label on, making the label first when the repository has none.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 * @param gh runs a `gh` call and returns its text
 */
function placeHold(repository: string, number: number, gh: Gh): void {
  gh(makeLabelArguments(repository));
  gh(putLabelArguments(repository, number));
}

/**
 * {@link isPullRequestHeld} of the pull request at `url` without holding the process still, each call run by `gh`.
 * @param url the address of the pull request to hold
 * @param gh runs a `gh` call and resolves to its text
 */
export async function isPullRequestHeldAsync(url: string, gh: AsyncGh): Promise<boolean> {
  const { repository, number } = changeOf(url);
  try {
    return await isHoldConfirmedAsync(repository, number, gh);
  } catch (error) {
    throw new Error(firstLine(error), { cause: error });
  }
}

/**
 * {@link isHoldConfirmed} without holding the process still: `repository`, `number` and `gh` as there.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 * @param gh runs a `gh` call and resolves to its text
 */
async function isHoldConfirmedAsync(repository: string, number: number, gh: AsyncGh): Promise<boolean> {
  await placeHoldAsync(repository, number, gh);
  const armedBefore = armStateIn(await gh(armStateArguments(repository, number)));
  for (const call of disarmCalls(repository, number, armedBefore)) await gh(call);
  const labels = labelNamesIn(await gh(labelsArguments(repository, number)));
  const state = armStateIn(await gh(armStateArguments(repository, number)));
  return isHeld(labels) && isDisarmed(state);
}

/**
 * {@link placeHold} without holding the process still.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 * @param gh runs a `gh` call and resolves to its text
 */
async function placeHoldAsync(repository: string, number: number, gh: AsyncGh): Promise<void> {
  await gh(makeLabelArguments(repository));
  await gh(putLabelArguments(repository, number));
}

/**
 * Takes {@link HOLD_LABEL} off the pull request at `url` and reads the labels back: true when it is off, and when it was never on. It arms nothing. THROWS as {@link isPullRequestHeld} does.
 * @param url the address of the pull request to release
 * @param gh runs a `gh` call and returns its text
 */
export const isPullRequestReleased = (url: string, gh: Gh): boolean => isLabelChangeConfirmed(url, { change: (repository, number) => liftHold(repository, number, gh), asked: isLifted, gh });

/**
 * Runs `change` on the labels of the pull request at `url`, then reads them back: true when `asked` says they are as the change meant. THROWS, in GitHub's own first line, for a call GitHub refuses. The release uses it.
 * @param url the address of the pull request
 * @param options the change, the check of its result and the runner, each named below
 * @param options.change makes the change to the pull request's labels
 * @param options.asked says whether the labels read back are as the change meant
 * @param options.gh runs a `gh` call and returns its text
 */
function isLabelChangeConfirmed(url: string, { change, asked, gh }: HoldChange): boolean {
  const { repository, number } = changeOf(url);
  try {
    change(repository, number);
    return asked(labelsOf(repository, number, gh));
  } catch (error) {
    throw new Error(firstLine(error), { cause: error });
  }
}

/**
 * Takes the hold label off, or finds it already gone.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 * @param gh runs a `gh` call and returns its text
 */
function liftHold(repository: string, number: number, gh: Gh): void {
  try {
    gh(liftArguments(repository, number));
  } catch (error) {
    if (!isNotThere(error)) throw error;
  }
}

/**
 * Whether the refusal `error` says the label is not there: a label GitHub says is not there is a label that is off.
 * @param error the error a `gh` call threw
 */
function isNotThere(error: unknown): boolean {
  const { stderr } = error as FailedCall;
  return NOT_THERE.test(`${typeof stderr === "string" ? stderr : ""}\n${String((error as Error)?.message ?? error)}`);
}

/**
 * {@link isPullRequestReleased} without holding the process still.
 * @param url the address of the pull request to release
 * @param gh runs a `gh` call and resolves to its text
 */
export const isPullRequestReleasedAsync = (url: string, gh: AsyncGh): Promise<boolean> => isLabelChangeConfirmedAsync(url, { change: (repository, number) => liftHoldAsync(repository, number, gh), asked: isLifted, gh });

/**
 * {@link isLabelChangeConfirmed} without holding the process still.
 * @param url the address of the pull request
 * @param options the change, the check of its result and the runner, each named below
 * @param options.change makes the change to the pull request's labels
 * @param options.asked says whether the labels read back are as the change meant
 * @param options.gh runs a `gh` call and resolves to its text
 */
async function isLabelChangeConfirmedAsync(url: string, { change, asked, gh }: AsyncHoldChange): Promise<boolean> {
  const { repository, number } = changeOf(url);
  try {
    await change(repository, number);
    return asked(await labelsOfAsync(repository, number, gh));
  } catch (error) {
    throw new Error(firstLine(error), { cause: error });
  }
}

/**
 * {@link liftHold} without holding the process still.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 * @param gh runs a `gh` call and resolves to its text
 */
async function liftHoldAsync(repository: string, number: number, gh: AsyncGh): Promise<void> {
  try {
    await gh(liftArguments(repository, number));
  } catch (error) {
    if (!isNotThere(error)) throw error;
  }
}
