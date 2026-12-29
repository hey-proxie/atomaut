import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { RecentRunRead, RecentRunsKind, RedCheckRead, SharedFailureRowRead } from "../../../../src/plugins/contracts/code-host-rows-classes.types.ts";
import { ensureLabel, fileLabelledRow } from "../gate/gate-row-writes.ts";
import type { ChangedFileEntry, ChangedFilesPageArguments, CheckRun, CheckRunsAnswer, CheckUrlJob, ClosingPullReference, ComparisonAnswer, JobAnswer, JobArguments, LabelledRowsReader, LabelNode, PullAnswer, PullArguments, RecentRunsArguments, RedCheckOfArguments, RedCheckReadParts, RunsAnswer, SharedFailureRowFiling, SharedFailureRowsArguments, SharedFailureSelection, WorkflowRunAnswer } from "./class-ci-reads.types.ts";

const RED_CONCLUSIONS = new Set(["failure", "timed_out"]);
/** The roll-up job (`gate`) reports OTHER jobs' results, so it names no cause. */
const ROLL_UP_CHECK = /(^|[\s/])gate$/i;
const RUN_AND_JOB = /\/actions\/runs\/(\d+)\/job\/(\d+)/;
const REPOSITORY_OF_ADDRESS = /^https:\/\/github\.com\/([^/]+\/[^/]+)\//;
const NEW_ROW_NUMBER = /\/issues\/(\d+)/;

/**
 * A refused call throws, and what a caller makes of that ("not touched", "the next tick retries") stays in core.
 * @param run the code host's runner
 * @param path the REST path to read
 */
const json = <Answer>(run: RowsRun, path: string): Answer => JSON.parse(run(["api", path]));

export function redCheckOf({ repo, number, head8, run }: RedCheckOfArguments): RedCheckRead | null {
  const pull = json<PullAnswer | null>(run, `repos/${repo}/pulls/${number}`);
  const sha = String(pull?.head?.sha ?? "");
  if (!sha.startsWith(head8)) return null;
  const checks = json<CheckRunsAnswer | null>(run, `repos/${repo}/commits/${sha}/check-runs?per_page=100`)?.check_runs ?? [];
  const red = redCheckOfHead(checks);
  const ids = RUN_AND_JOB.exec(String(red?.details_url ?? ""));
  if (red === undefined || ids === null) return null;
  const workflowRun = json<WorkflowRunAnswer>(run, `repos/${repo}/actions/runs/${ids[1]}`);
  return redCheckRead({ pull, workflowRun, ids, repo, run });
}

/**
 * The red check's read as the caller answers it: the pull's head branch, the workflow run's name and attempt, and the failed job's log.
 * @param read the pull, the workflow run and the job's ids the read is made of, with the repo and the run that answer
 * @param read.pull the pull request the head was read from
 * @param read.workflowRun the workflow run the red check's job belongs to
 * @param read.ids the run and job ids read off the red check's address
 * @param read.repo the repository the reads are for
 * @param read.run the code host's runner
 * @returns the red check's read
 */
function redCheckRead(read: RedCheckReadParts): RedCheckRead {
  return { branch: String(read.pull?.head?.ref ?? ""), workflow: String(read.workflowRun.name ?? ""), runAttempt: Number(read.workflowRun.run_attempt ?? 1), log: jobLogTextOf({ repo: read.repo, jobId: read.ids[2], run: read.run }) };
}

/**
 * The red check of a head that is classified: the first failing check that is not the roll-up, else the first failing one.
 * @param checks the check runs of the head, as GitHub lists them
 */
function redCheckOfHead(checks: readonly CheckRun[]): CheckRun | undefined {
  const reds = checks.filter((check) => RED_CONCLUSIONS.has(String(check.conclusion)));
  return reds.find((check) => !ROLL_UP_CHECK.test(String(check.name ?? ""))) ?? reds[0];
}

/**
 * The log of job `jobId`, read with its colour codes. An Actions log carries colour codes, and `gh api` exits 1 on any terminal escape sequence unless told to allow it, so without the flag the read never returned.
 * @param args the job and the runner it is read with
 * @param args.repo the repository the job is in
 * @param args.jobId the job's id
 * @param args.run the code host's runner
 */
export function jobLogTextOf({ repo, jobId, run }: JobArguments): string {
  return run(["api", `repos/${repo}/actions/jobs/${jobId}/logs`, "--allow-escape-sequences"]);
}

/**
 * The path of the workflow runs a kind lists: the newest on `main`, or the newest that failed for a pull request.
 * @param repository the repository whose runs are listed
 * @param kind which runs: the newest on `main`, or the newest failed for a pull request
 * @param limit how many runs the page holds
 */
const runsPathOf = (repository: string, kind: RecentRunsKind, limit: number): string => (kind === "on-main"
  ? `repos/${repository}/actions/runs?branch=main&per_page=${limit}`
  : `repos/${repository}/actions/runs?status=failure&event=pull_request&per_page=${limit}`);

export function recentRunsOf({ repo, kind, limit, run }: RecentRunsArguments): RecentRunRead[] {
  const runs = json<RunsAnswer | null>(run, runsPathOf(repo, kind, limit))?.workflow_runs ?? [];
  return runs.map((entry) => ({ name: entry.name, conclusion: entry.conclusion, headBranch: entry.head_branch, updatedAt: entry.updated_at }));
}

export function jobOfCheckUrl(detailsUrl: string): CheckUrlJob | null {
  const ids = RUN_AND_JOB.exec(detailsUrl);
  const repository = REPOSITORY_OF_ADDRESS.exec(detailsUrl)?.[1];
  return ids === null || repository === undefined ? null : { repo: repository, jobId: ids[2] };
}

export function jobFailedStepOf({ repo, jobId, run }: JobArguments): string | null {
  const job = json<JobAnswer | null>(run, `repos/${repo}/actions/jobs/${jobId}`);
  const step = (job?.steps ?? []).find((candidate) => candidate.conclusion === "failure");
  return step === undefined ? null : String(step.name);
}

export function changedFilesPageOf({ repo, number, perPage, run }: ChangedFilesPageArguments): string[] | null {
  const files = json<unknown>(run, `repos/${repo}/pulls/${number}/files?per_page=${perPage}`);
  return Array.isArray(files) ? files.map((file: ChangedFileEntry) => String(file.filename)) : null;
}

export function pullMergedAtOf({ repo, number, run }: PullArguments): string | null {
  const pull = json<PullAnswer | null>(run, `repos/${repo}/pulls/${number}`);
  return pull?.merged_at ? String(pull.merged_at) : null;
}

export function openPullBehindBy({ repo, number, run }: PullArguments): number | null {
  const pull = json<PullAnswer | null>(run, `repos/${repo}/pulls/${number}`);
  if (pull?.state !== "open") return null;
  const comparison = json<ComparisonAnswer | null>(run, `repos/${repo}/compare/${pull.base?.ref ?? "main"}...${pull.head?.sha}`);
  return Number(comparison?.behind_by ?? 0);
}

export function updatePullBranch({ repo, number, run }: PullArguments): void {
  run(["api", "-X", "PUT", `repos/${repo}/pulls/${number}/update-branch`]);
}

/** The fields the refresh of a merged fix reads of an incident row, asked of the connection. */
const SHARED_FAILURE_ROW_SELECT = "number body createdAt closedAt labels(first:20){nodes{name}} closedByPullRequestsReferences(first:10){nodes{number repository{nameWithOwner}}}";

/**
 * Files the incident row: its label first (created, or its description updated), then the row. The number is read off the address `gh` prints, `null` when it names none.
 * @param args the incident row and its label
 * @param args.label the label the row carries
 * @param args.description the label's description
 * @param args.title the row's title
 * @param args.body the row's body
 * @param args.run the code host's runner
 */
export function fileSharedFailureRow({ label, description, title, body, run }: SharedFailureRowFiling): number | null {
  ensureLabel({ name: label, description, run });
  const printed = fileLabelledRow({ title, label, body, run });
  return Number(NEW_ROW_NUMBER.exec(printed)?.[1] ?? NaN) || null;
}

/**
 * The incident rows in the shape the refresh reads: `readRowsByLabel` is the plugin's, so a read that is not a list THROWS here as it does there.
 * @param read the reader of a label's rows, `readRowsByLabel`
 * @param args the rows asked for
 * @param args.label the label the rows carry
 * @param args.state whether open or closed rows are read
 * @param args.newest how many of the newest rows are read
 * @param args.run the code host's runner
 */
export function sharedFailureRowsOf(read: LabelledRowsReader, { label, state, newest, run }: SharedFailureRowsArguments): SharedFailureRowRead[] {
  return read<SharedFailureSelection>({ label, state: state === "open" ? "OPEN" : "CLOSED", newest, run, select: SHARED_FAILURE_ROW_SELECT })
    .map((row) => ({
      number: Number(row.number), body: String(row.body ?? ""), createdAt: row.createdAt, ...(row.closedAt !== undefined && { closedAt: row.closedAt }),
      labels: (row.labels?.nodes ?? []).map((node: LabelNode) => String(node.name)),
      closedBy: (row.closedByPullRequestsReferences?.nodes ?? []).map((pull: ClosingPullReference) => ({ number: pull.number, repo: pull.repository?.nameWithOwner })),
    }));
}
