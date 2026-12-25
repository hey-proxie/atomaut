import type { QueueFailure, QueueFailureJob } from "../../../src/plugins/contracts/code-host.ts";
import type { AsyncGh, Gh } from "../gh.ts";
import { pullOf } from "../pulls/pull-feedback.ts";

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
 * The `gh` arguments that read the jobs of run `runId` of `repo`.
 * @param repo the repository, as owner/name
 * @param runId the id of the run
 */
export const jobsArgs = (repo: string, runId: number): string[] => ["api", `repos/${repo}/actions/runs/${runId}/jobs?filter=latest&per_page=${PER_PAGE}`];

/**
 * The `gh` arguments that read the runs of the merge group at `groupCommit` of `repo`.
 * @param repo the repository, as owner/name
 * @param groupCommit the commit of the merge group
 */
const groupRunsArgs = (repo: string, groupCommit: string): string[] => ["api", `repos/${repo}/actions/runs?event=merge_group&head_sha=${groupCommit}&per_page=${PER_PAGE}`];

/** One run of a merge group as far as the board reads it. */
type GroupRun = { id: number; html_url: string; conclusion?: unknown };

/**
 * Whether `runs` is a list of at least one run that names its id and its page.
 * @param runs the parsed runs of a merge group, of any shape
 */
const isRunList = (runs: unknown): runs is GroupRun[] =>
  Array.isArray(runs) && runs.length > 0 && runs.every((run) => Number.isInteger(run?.id) && typeof run.html_url === "string");

/**
 * The failing `merge_group` run behind the removal of the pull request at `url` from the merge group at `groupCommit`: the commit is the `head_sha` of that group's runs, so the
 * run is found exactly and not by time. Every run of the group that failed is read, and the failing jobs of them all are listed under the first. Null for "could not ask": an address that is no pull request, a commit that is no commit, no run for it, a refused read and an answer of another shape.
 * The removals are read in `pulls/pull-feedback.ts`; this read is made only when the board is about to answer one, since it takes two REST reads.
 * @param url the address of the pull request that was removed
 * @param groupCommit the commit of the merge group it was removed from
 * @param gh runs a `gh` call and returns its text
 */
export function readQueueFailure(url: string, groupCommit: string, gh: Gh): QueueFailure | null {
  const repo = groupOf(url, groupCommit);
  if (repo === null) return null;
  return failureOfGroup(repo, groupCommit, gh);
}

/**
 * The failure of the merge group at `groupCommit` of `repo`, read with `gh`, or null when any of its reads is refused or answers in another shape.
 * @param repo the repository, as owner/name
 * @param groupCommit the commit of the merge group
 * @param gh runs a `gh` call and returns its text
 */
function failureOfGroup(repo: string, groupCommit: string, gh: Gh): QueueFailure | null {
  try {
    return failureOfRuns(repo, groupRunsIn(gh(groupRunsArgs(repo, groupCommit))), gh);
  } catch {
    return null;
  }
}

/**
 * The failure behind `runs` of `repo`, reading the jobs of every failed run with `gh`, or null when `runs` is null.
 * @param repo the repository, as owner/name
 * @param runs the runs of the merge group, or null when they could not be read
 * @param gh runs a `gh` call and returns its text
 */
function failureOfRuns(repo: string, runs: GroupRun[] | null, gh: Gh): QueueFailure | null {
  if (runs === null) return null;
  const failed = runs.filter((run) => FAILED.has(run.conclusion));
  const first = failed[0] ?? runs[0];
  return { runId: first.id, runUrl: first.html_url, jobs: failed.flatMap((run) => failedJobsIn(repo, run, gh(jobsArgs(repo, run.id)))) };
}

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
 * @param repo the repository, as owner/name
 * @param run the run whose jobs these are
 * @param run.id the id of the run
 * @param text the text `gh` printed for the run's jobs
 */
export function failedJobsIn(repo: string, run: { id: number }, text: string): QueueFailureJob[] {
  const jobs: unknown = JSON.parse(text).jobs;
  if (!Array.isArray(jobs)) throw new Error("the jobs of a run did not answer");
  return jobs.filter((job) => FAILED.has(job?.conclusion) && typeof job.name === "string" && Number.isInteger(job.id)).map((job) => {
    const steps: { name?: unknown; conclusion?: unknown; number?: unknown }[] = Array.isArray(job.steps) ? job.steps : [];
    const failing = steps.filter((step) => FAILED.has(step.conclusion) && typeof step.name === "string").sort((a, b) => Number(a.number) - Number(b.number))[0];
    return { name: job.name, step: failing === undefined ? null : String(failing.name), detailsUrl: `https://github.com/${repo}/actions/runs/${run.id}/job/${job.id}` };
  });
}

/**
 * {@link readQueueFailure} without holding the process still: the same reads in the same order, one run's jobs at a time.
 * @param url the address of the pull request that was removed
 * @param groupCommit the commit of the merge group it was removed from
 * @param gh runs a `gh` call and resolves to its text
 */
export async function readQueueFailureAsync(url: string, groupCommit: string, gh: AsyncGh): Promise<QueueFailure | null> {
  const repo = groupOf(url, groupCommit);
  if (repo === null) return null;
  return failureOfGroupAsync(repo, groupCommit, gh);
}

/**
 * {@link failureOfGroup} without holding the process still: `repo`, `groupCommit` and `gh` as there.
 * @param repo the repository, as owner/name
 * @param groupCommit the commit of the merge group
 * @param gh runs a `gh` call and resolves to its text
 */
async function failureOfGroupAsync(repo: string, groupCommit: string, gh: AsyncGh): Promise<QueueFailure | null> {
  try {
    return await failureOfRunsAsync(repo, groupRunsIn(await gh(groupRunsArgs(repo, groupCommit))), gh);
  } catch {
    return null;
  }
}

/**
 * {@link failureOfRuns} without holding the process still: `repo`, `runs` and `gh` as there, one run's jobs at a time.
 * @param repo the repository, as owner/name
 * @param runs the runs of the merge group, or null when they could not be read
 * @param gh runs a `gh` call and resolves to its text
 */
async function failureOfRunsAsync(repo: string, runs: GroupRun[] | null, gh: AsyncGh): Promise<QueueFailure | null> {
  if (runs === null) return null;
  const failed = runs.filter((run) => FAILED.has(run.conclusion));
  const first = failed[0] ?? runs[0];
  const jobs: QueueFailureJob[] = [];
  for (const run of failed) jobs.push(...failedJobsIn(repo, run, await gh(jobsArgs(repo, run.id))));
  return { runId: first.id, runUrl: first.html_url, jobs };
}

/**
 * The head the merge group at `groupCommit` was built from: its second parent, the pull request's commit that was merged in. Null for an address that is no pull request, a commit that is no commit, a refused read and a commit with one parent.
 * @param url the address of the pull request that was removed
 * @param groupCommit the commit of the merge group it was removed from
 * @param gh runs a `gh` call and resolves to its text
 */
export async function readQueuedHead(url: string, groupCommit: string, gh: AsyncGh): Promise<string | null> {
  const repo = groupOf(url, groupCommit);
  return repo === null ? null : secondParentOf(repo, groupCommit, gh);
}

/** The second parent of `commit` of `repo`, read with `gh`, or null when the read is refused or the commit has one parent. */
async function secondParentOf(repo: string, commit: string, gh: AsyncGh): Promise<string | null> {
  try {
    const head: unknown = JSON.parse(await gh(["api", `repos/${repo}/commits/${commit}`])).parents?.[1]?.sha;
    return typeof head === "string" ? head : null;
  } catch {
    return null;
  }
}

/**
 * The `gh` arguments that read the labels of pull request `number` of `repo`.
 * @param repo the repository, as owner/name
 * @param number the number of the pull request
 */
const labelsArgs = (repo: string, number: number): string[] => ["api", `repos/${repo}/issues/${number}/labels?per_page=${PER_PAGE}`];

/**
 * The `gh` arguments that take the hold label off pull request `number` of `repo`.
 * @param repo the repository, as owner/name
 * @param number the number of the pull request
 */
const liftArgs = (repo: string, number: number): string[] => ["api", "-X", "DELETE", `repos/${repo}/issues/${number}/labels/${encodeURIComponent(HOLD_LABEL)}`];

/**
 * The `gh` arguments that make the hold label, which `--force` leaves as it is but for its description.
 * @param repo the repository, as owner/name
 */
const makeLabelArgs = (repo: string): string[] => ["label", "create", HOLD_LABEL, "--force", "--description", HOLD_DESCRIPTION, "--color", HOLD_COLOR, "-R", repo];
/**
 * The `gh` arguments that put the hold label on pull request `number` of `repo`.
 * @param repo the repository, as owner/name
 * @param number the number of the pull request
 */
const putLabelArgs = (repo: string, number: number): string[] => ["api", "-X", "POST", `repos/${repo}/issues/${number}/labels`, "-f", `labels[]=${HOLD_LABEL}`];

const isHeld = (labels: readonly string[]): boolean => labels.includes(HOLD_LABEL);
const isLifted = (labels: readonly string[]): boolean => !labels.includes(HOLD_LABEL);

/**
 * Holds the pull request at `url` from merging: puts {@link HOLD_LABEL} on it, then turns auto-merge off, then takes it out of the merge queue, and reads all three back. The label goes first so that no arm bot arms it in between.
 * True when all three are as asked. `gh` runs each call. THROWS, in GitHub's own first line, for an address that is no pull request and for a call GitHub refuses.
 * It writes, so it is made only when the board is about to hold, not with the watch's reads.
 * @param url the address of the pull request to hold
 * @param gh runs a `gh` call and returns its text
 */
export function holdPullRequest(url: string, gh: Gh): boolean {
  const { repo, number } = changeOf(url);
  try {
    return holdAndRead(repo, number, gh);
  } catch (err) {
    throw new Error(firstLine(err));
  }
}

/**
 * The writes of a hold of pull request `number` of `repo`, then its read back, each run by `gh`.
 * @param repo the repository, as owner/name
 * @param number the number of the pull request
 * @param gh runs a `gh` call and returns its text
 */
function holdAndRead(repo: string, number: number, gh: Gh): boolean {
  placeHold(repo, number, gh);
  for (const call of disarmCalls(repo, number, armStateIn(gh(armStateArgs(repo, number))))) gh(call);
  const labels = labelNamesIn(gh(labelsArgs(repo, number)));
  const state = armStateIn(gh(armStateArgs(repo, number)));
  return isHeld(labels) && isDisarmed(state);
}

/** What says whether a pull request can still merge by itself, and the id it is dequeued by. */
type ArmState = { id: string; autoMergeRequest?: unknown; mergeQueueEntry?: unknown };

const ARM_STATE_QUERY = "query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){id autoMergeRequest{enabledAt} mergeQueueEntry{state}}}}";
const DEQUEUE_MUTATION = "mutation($id:ID!){dequeuePullRequest(input:{id:$id}){mergeQueueEntry{state}}}";

const armStateArgs = (repo: string, number: number): string[] => {
  const [owner, name] = repo.split("/");
  return ["api", "graphql", "-f", `query=${ARM_STATE_QUERY}`, "-f", `o=${owner}`, "-f", `r=${name}`, "-F", `n=${number}`, "--jq", ".data.repository.pullRequest"];
};

/**
 * The arm state in the `text` that `gh` printed. THROWS when the answer is not a pull request.
 * @param text the text `gh` printed for the pull request
 */
function armStateIn(text: string): ArmState {
  const state = JSON.parse(text) as ArmState | null;
  if (typeof state?.id !== "string") throw new Error("the pull request did not say whether it is armed");
  return state;
}

const isDisarmed = ({ autoMergeRequest, mergeQueueEntry }: ArmState): boolean => !autoMergeRequest && !mergeQueueEntry;

/**
 * The calls that turn off, on pull request `number` of `repo` with node `id`, what is on: its `autoMergeRequest` and its `mergeQueueEntry`.
 * @param repo the repository, as owner/name
 * @param number the number of the pull request
 * @param state the arm state of the pull request
 * @param state.id the pull request's node id
 * @param state.autoMergeRequest set while auto-merge is on
 * @param state.mergeQueueEntry set while the pull request is in the merge queue
 */
const disarmCalls = (repo: string, number: number, { id, autoMergeRequest, mergeQueueEntry }: ArmState): string[][] => [
  ...(autoMergeRequest ? [["pr", "merge", String(number), "--disable-auto", "--repo", repo]] : []),
  ...(mergeQueueEntry ? [["api", "graphql", "-f", `query=${DEQUEUE_MUTATION}`, "-f", `id=${id}`]] : []),
];

/**
 * The repository (`owner/name`) and number of the pull request at `url`. THROWS for an address that is no pull request.
 * @param url the address of the pull request
 */
function changeOf(url: string): { repo: string; number: number } {
  const pull = pullOf(url);
  if (pull === null) throw new Error(`${url} is not a GitHub pull request address`);
  return { repo: `${pull.owner}/${pull.repo}`, number: pull.number };
}

/**
 * The names of the labels in the text `gh` printed. THROWS when the answer is not a list.
 * @param text the text `gh` printed for the labels
 */
function labelNamesIn(text: string): string[] {
  const labels: unknown = JSON.parse(text);
  if (!Array.isArray(labels)) throw new Error("the labels of the pull request did not answer");
  return labels.map((label) => String(label?.name));
}

/**
 * The first line `gh` printed that says something, with the command `execFileSync`-style messages begin with left out.
 * @param err the error a `gh` call threw
 */
function firstLine(err: unknown): string {
  const { stderr } = err as { stderr?: unknown };
  const text = typeof stderr === "string" && stderr.trim() !== "" ? stderr : String((err as Error)?.message ?? err);
  return text.split("\n").map((line) => line.trim()).find((line) => line !== "" && !line.startsWith("Command failed:")) ?? "GitHub refused the request";
}

/**
 * Puts the hold label on, making the label first when the repository has none.
 * @param repo the repository, as owner/name
 * @param number the number of the pull request
 * @param gh runs a `gh` call and returns its text
 */
function placeHold(repo: string, number: number, gh: Gh): void {
  gh(makeLabelArgs(repo));
  gh(putLabelArgs(repo, number));
}

/**
 * {@link holdPullRequest} of the pull request at `url` without holding the process still, each call run by `gh`.
 * @param url the address of the pull request to hold
 * @param gh runs a `gh` call and resolves to its text
 */
export async function holdPullRequestAsync(url: string, gh: AsyncGh): Promise<boolean> {
  const { repo, number } = changeOf(url);
  try {
    return await holdAndReadAsync(repo, number, gh);
  } catch (err) {
    throw new Error(firstLine(err));
  }
}

/**
 * {@link holdAndRead} without holding the process still: `repo`, `number` and `gh` as there.
 * @param repo the repository, as owner/name
 * @param number the number of the pull request
 * @param gh runs a `gh` call and resolves to its text
 */
async function holdAndReadAsync(repo: string, number: number, gh: AsyncGh): Promise<boolean> {
  await placeHoldAsync(repo, number, gh);
  for (const call of disarmCalls(repo, number, armStateIn(await gh(armStateArgs(repo, number))))) await gh(call);
  const labels = labelNamesIn(await gh(labelsArgs(repo, number)));
  const state = armStateIn(await gh(armStateArgs(repo, number)));
  return isHeld(labels) && isDisarmed(state);
}

/**
 * {@link placeHold} without holding the process still.
 * @param repo the repository, as owner/name
 * @param number the number of the pull request
 * @param gh runs a `gh` call and resolves to its text
 */
async function placeHoldAsync(repo: string, number: number, gh: AsyncGh): Promise<void> {
  await gh(makeLabelArgs(repo));
  await gh(putLabelArgs(repo, number));
}

/**
 * Takes {@link HOLD_LABEL} off the pull request at `url` and reads the labels back: true when it is off, and when it was never on. It arms nothing. THROWS as {@link holdPullRequest} does.
 * @param url the address of the pull request to release
 * @param gh runs a `gh` call and returns its text
 */
export const releasePullRequest = (url: string, gh: Gh): boolean => changedHold(url, { change: (repo, number) => liftHold(repo, number, gh), asked: isLifted, gh });

/** What {@link changedHold} is asked besides the address: the change, the check of the labels it leaves and the runner. */
type HoldChange = { change: (repo: string, number: number) => void; asked: (labels: readonly string[]) => boolean; gh: Gh };

/** What {@link changedHoldAsync} is asked besides the address: the change, the check of the labels it leaves and the async runner. */
type AsyncHoldChange = { change: (repo: string, number: number) => Promise<void>; asked: (labels: readonly string[]) => boolean; gh: AsyncGh };

/**
 * Runs `change` on the labels of the pull request at `url`, then reads them back: true when `asked` says they are as the change meant. THROWS, in GitHub's own first line, for a call GitHub refuses. The release uses it.
 * @param url the address of the pull request
 * @param options the change, the check of its result and the runner, each named below
 * @param options.change makes the change to the pull request's labels
 * @param options.asked says whether the labels read back are as the change meant
 * @param options.gh runs a `gh` call and returns its text
 */
function changedHold(url: string, { change, asked, gh }: HoldChange): boolean {
  const { repo, number } = changeOf(url);
  try {
    change(repo, number);
    return asked(labelNamesIn(gh(labelsArgs(repo, number))));
  } catch (err) {
    throw new Error(firstLine(err));
  }
}

/**
 * Takes the hold label off, or finds it already gone.
 * @param repo the repository, as owner/name
 * @param number the number of the pull request
 * @param gh runs a `gh` call and returns its text
 */
function liftHold(repo: string, number: number, gh: Gh): void {
  try {
    gh(liftArgs(repo, number));
  } catch (err) {
    if (!isNotThere(err)) throw err;
  }
}

/**
 * Whether the refusal `err` says the label is not there: a label GitHub says is not there is a label that is off.
 * @param err the error a `gh` call threw
 */
function isNotThere(err: unknown): boolean {
  const { stderr } = err as { stderr?: unknown };
  return NOT_THERE.test(`${typeof stderr === "string" ? stderr : ""}\n${String((err as Error)?.message ?? err)}`);
}

/**
 * {@link releasePullRequest} without holding the process still.
 * @param url the address of the pull request to release
 * @param gh runs a `gh` call and resolves to its text
 */
export const releasePullRequestAsync = (url: string, gh: AsyncGh): Promise<boolean> => changedHoldAsync(url, { change: (repo, number) => liftHoldAsync(repo, number, gh), asked: isLifted, gh });

/**
 * {@link changedHold} without holding the process still.
 * @param url the address of the pull request
 * @param options the change, the check of its result and the runner, each named below
 * @param options.change makes the change to the pull request's labels
 * @param options.asked says whether the labels read back are as the change meant
 * @param options.gh runs a `gh` call and resolves to its text
 */
async function changedHoldAsync(url: string, { change, asked, gh }: AsyncHoldChange): Promise<boolean> {
  const { repo, number } = changeOf(url);
  try {
    await change(repo, number);
    return asked(labelNamesIn(await gh(labelsArgs(repo, number))));
  } catch (err) {
    throw new Error(firstLine(err));
  }
}

/**
 * {@link liftHold} without holding the process still.
 * @param repo the repository, as owner/name
 * @param number the number of the pull request
 * @param gh runs a `gh` call and resolves to its text
 */
async function liftHoldAsync(repo: string, number: number, gh: AsyncGh): Promise<void> {
  try {
    await gh(liftArgs(repo, number));
  } catch (err) {
    if (!isNotThere(err)) throw err;
  }
}
