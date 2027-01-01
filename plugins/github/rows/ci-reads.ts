/**
 * This file spawns nothing: `index.test.ts` holds this folder to that. Each read THROWS when it could not be made or its answer is not the shape asked for, so a caller that turns a throw into
 * "could not ask" can never read a refused call as an empty one.
 * It stays in the plugin because the committed call baseline (`gh-call-ratchet.test.ts`) does not let a file outside the plugin gain a call to the tracker's CLI, and a new file has no entry.
 */
import type { WorkflowRun } from "../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import type { CiJob, RedRun, RowsRun as Run } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import { conclusionArguments, rerunArguments } from "../checks/check-runs.ts";
import type { ChangeBody, ChangeHead, CheckRunListBody, CheckRunPage, JobListBody, RowStateBody, RunListBody, WorkflowRunsSelection } from "./ci-reads.types.ts";

const parse = <Body>(text: string, what: string): Body => {
  const body = JSON.parse(text);
  if (body === null || typeof body !== "object") throw new Error(`the API returned no ${what}`);
  return body;
};

/**
 * The head commit of one change. Throws on an empty answer.
 * @param repository the repository, as `owner/name`
 * @param number the change's number
 * @param run the executor that runs `gh`
 */
export function headOfChange(repository: string, number: string | number, run: Run): string {
  const head = run(["pr", "view", String(number), "--repo", repository, "--json", "headRefOid", "-q", ".headRefOid"]).trim();
  if (head === "") throw new Error("the change head was empty");
  return head;
}

/**
 * The runs of `workflow` on `main` for one `event=<name>` filter, as the REST body carries them.
 * @param repository the repository, as `owner/name`
 * @param runs which runs to list
 * @param runs.workflow the workflow's file name
 * @param runs.eventFilter the `event=<name>` filter the runs are asked for
 * @param run the executor that runs `gh`
 */
export function workflowRunsOf(repository: string, { workflow, eventFilter }: WorkflowRunsSelection, run: Run): WorkflowRun[] {
  const body = parse<RunListBody>(run(["api", "--method", "GET", `repos/${repository}/actions/workflows/${workflow}/runs`, "-f", "branch=main", "-f", eventFilter, "-f", "per_page=10"]), "run list");
  return Array.isArray(body.workflow_runs) ? body.workflow_runs : [];
}

/**
 * The jobs of one workflow run. Throws when the answer carries no job list.
 * @param repository the repository, as `owner/name`
 * @param runId the workflow run's id
 * @param run the executor that runs `gh`
 */
export function jobsOfRun(repository: string, runId: string | number, run: Run): CiJob[] {
  const body = parse<JobListBody>(run(["api", `repos/${repository}/actions/runs/${runId}/jobs?per_page=100`]), "job list");
  if (!Array.isArray(body.jobs)) throw new TypeError("the API returned no job list");
  return body.jobs;
}

/**
 * The failed steps' log of one workflow run: `job\tstep\tline` for every failed job.
 * @param repository the repository, as `owner/name`
 * @param runId the workflow run's id
 * @param run the executor that runs `gh`
 */
export function failedLogOfRun(repository: string, runId: string | number, run: Run): string {
  return run(["run", "view", String(runId), "--repo", repository, "--log-failed"]);
}

/**
 * `OPEN` or `CLOSED` (upper-cased), or `""` for an answer that carries no state. Throws when the row could not be read, naming why in the runner's own message.
 * @param repository the repository, as `owner/name`
 * @param number the row's number
 * @param run the executor that runs `gh`
 */
export function stateOfRow(repository: string, number: string | number, run: Run): string {
  const row = parse<RowStateBody>(run(["issue", "view", String(number), "--repo", repository, "--json", "state"]), "row");
  return String(row?.state ?? "").toUpperCase();
}

const RED_CONCLUSIONS = new Set(["failure", "timed_out"]);
const ROLL_UP_CHECK = /(^|[\s/])gate$/i;
const RUN_AND_JOB = /\/actions\/runs\/(\d+)\/job\/(\d+)/;

/**
 * THE RUN A RED PULL REQUEST'S CLASSIFIED CHECK BELONGS TO: the first failing check that is not the roll-up `gate`, else the first failing one, as `readCiFailure` picks it.
 * `null` when the head is no longer the one named (`head8`), when nothing is red, or when the red check is not an Actions job. Reads only, and throws on an unreadable answer.
 * It picks with the same patterns as `ci-failure-class.ts`, so the run it reruns is the run whose log was read.
 * @param repository the repository, as `owner/name`
 * @param head the pull request at the head the caller read
 * @param head.number the pull request's number
 * @param head.head8 the first eight characters of the head commit the caller read
 * @param run the executor that runs `gh`
 */
export function redRunOfHead(repository: string, { number, head8 }: ChangeHead, run: Run): RedRun | null {
  const sha = String(parse<ChangeBody>(run(["api", `repos/${repository}/pulls/${number}`]), "change")?.head?.sha ?? "");
  if (!sha.startsWith(head8)) return null;
  const reds = checkRunsOfHead(repository, sha, run).checks.filter((check) => RED_CONCLUSIONS.has(String(check.conclusion)));
  const red = reds.find((check) => !ROLL_UP_CHECK.test(String(check.name ?? ""))) ?? reds[0];
  const ids = RUN_AND_JOB.exec(String(red?.details_url ?? ""));
  return red === undefined || ids === null ? null : { runId: Number(ids[1]), conclusion: red.conclusion ?? null };
}

/**
 * The newest check run of each name on `head`, and how many exist (`total`, which is more than `checks.length` when a page was not read).
 * @param repository the repository, as `owner/name`
 * @param head the head commit to read the check runs of
 * @param run the executor that runs `gh`
 */
export function checkRunsOfHead(repository: string, head: string, run: Run): CheckRunPage {
  const body = parse<CheckRunListBody>(run(["api", `repos/${repository}/commits/${head}/check-runs?per_page=100`]), "check-run list");
  if (!Array.isArray(body.check_runs)) throw new TypeError("the API returned no check-run list");
  return { checks: body.check_runs, total: typeof body.total_count === "number" ? body.total_count : body.check_runs.length };
}

/**
 * THE WRITE: rerun the failed jobs of one workflow run, or the whole of a cancelled one ({@link rerunArguments}). A refused read or rerun THROWS, so a caller cannot read it as done.
 * @param repository the repository, as `owner/name`
 * @param runId the workflow run's id
 * @param run the executor that runs `gh`
 */
export function rerunFailedJobsOf(repository: string, runId: string | number, run: Run): void {
  const named = { repo: repository, runId: Number(runId) };
  const conclusion = run(conclusionArguments(named));
  run(rerunArguments(named, conclusion));
}
