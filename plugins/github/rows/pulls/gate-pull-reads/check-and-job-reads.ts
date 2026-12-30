import type { ActionsJob } from "../../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import { presentFields } from "../../../present-fields.ts";
import type { ActionsJobRequest, CheckRunSummary, CommitArguments, MergeGroupJobsRequest, MergeGroupRun, MergeGroupRunsRequest } from "./check-and-job-reads.types.ts";

/**
 * The names of the check runs that concluded `failure` at `commit` (an abbreviation resolves), without repeats. THROWS when the read is refused.
 * @param request the repository, the commit and the executor that asks
 * @param request.repo the repository, as `owner/name`
 * @param request.commit the commit, or an abbreviation of it
 * @param request.run the executor that runs `gh`
 */
export function failingCheckNamesAt({ repo, commit, run }: CommitArguments): string[] {
  const out = run(["api", `repos/${repo}/commits/${commit}/check-runs?per_page=100`, "--paginate", "--jq", '.check_runs[] | select(.conclusion == "failure") | .name']);
  return [...new Set(out.split("\n").map((line) => line.trim()).filter((line) => line !== ""))];
}

/**
 * The check runs at `commit` with each one's `output.summary`, where a check says what clears it. THROWS when the read is refused.
 * @param request the repository, the commit and the executor that asks
 * @param request.repo the repository, as `owner/name`
 * @param request.commit the commit whose check runs are read
 * @param request.run the executor that runs `gh`
 */
export function checkRunSummariesAt({ repo, commit, run }: CommitArguments): CheckRunSummary[] {
  const out = run(["api", `repos/${repo}/commits/${commit}/check-runs?per_page=100`, "--paginate", "--jq", ".check_runs[] | {id, name, summary: .output.summary}"]);
  return out.split("\n").filter((line) => line.trim() !== "").map((line) => JSON.parse(line));
}

/**
 * The newest 50 `merge_group` runs of `repo`: their id, branch and creation time, and (with `withConclusion`) how each concluded. THROWS when the read is refused.
 * @param request the repository, whether conclusions are read, and the executor that asks
 * @param request.repo the repository, as `owner/name`
 * @param request.withConclusion whether each run's conclusion is read too
 * @param request.run the executor that runs `gh`
 */
export function mergeGroupRunsOf({ repo, withConclusion, run }: MergeGroupRunsRequest): MergeGroupRun[] {
  const fields = withConclusion ? "{id, head_branch, conclusion, created_at}" : "{id, head_branch, created_at}";
  const listed: unknown[] = JSON.parse(run(["api", `repos/${repo}/actions/runs?event=merge_group&per_page=50`, "--jq", `[.workflow_runs[] | ${fields}]`]));
  return listed.map((one) => presentFields<MergeGroupRun>(one));
}

/** What the gate reads of a job to tell whether it ever got a runner: its conclusion, the runner it ran on and how many steps it ran. */
const JOB_FIELDS = "{conclusion, runner_name, steps: (.steps // [] | length)}";

/**
 * The jobs of workflow run `runId`, each with {@link JOB_FIELDS}. THROWS when the read is refused.
 * @param request the repository, the run and the executor that asks
 * @param request.repo the repository, as `owner/name`
 * @param request.runId the id of the workflow run
 * @param request.run the executor that runs `gh`
 */
export function jobsOfMergeGroupRun({ repo, runId, run }: MergeGroupJobsRequest): ActionsJob[] {
  return JSON.parse(run(["api", `repos/${repo}/actions/runs/${runId}/jobs?per_page=100`, "--jq", `[.jobs[] | ${JOB_FIELDS}]`]));
}

/**
 * One Actions job, with {@link JOB_FIELDS}. THROWS when the read is refused.
 * @param request the repository, the job and the executor that asks
 * @param request.repo the repository, as `owner/name`
 * @param request.jobId the id of the job
 * @param request.run the executor that runs `gh`
 */
export function actionsJobOf({ repo, jobId, run }: ActionsJobRequest): ActionsJob {
  return JSON.parse(run(["api", `repos/${repo}/actions/jobs/${jobId}`, "--jq", JOB_FIELDS]));
}
