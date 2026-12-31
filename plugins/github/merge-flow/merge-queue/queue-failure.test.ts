import assert from "node:assert/strict";
import { test } from "node:test";

import { GhFailureError } from "../../gh.ts";
import type { GhAnswers } from "./queue-failure.test.types.ts";
import { readQueueFailure } from "./queue-failure.ts";

const REPO = "a11ign/announcement-emulator";
const URL = `https://github.com/${REPO}/pull/18`;
/** The merge groups the queue removed the pull request from, as the timeline's `beforeCommit` names them: each is the `head_sha` of one `merge_group` run. */
const GROUPS = ["3a79176dacf2b6c34571d8c490daf1cb946dee88", "a2aa4d8cc7e64b33c6946186251f6c881f8bced8", "79fda13836b308534d7d3672e7cc859d75bad1f3"];
const LAST_RUN = 40_192_667_644;

const RUNS = { workflow_runs: [{ id: LAST_RUN, html_url: `https://github.com/${REPO}/actions/runs/${LAST_RUN}`, conclusion: "failure", event: "merge_group", head_sha: GROUPS[2], name: "ci" }] };
const JOBS = { jobs: [
  { id: 121_166_812_239, name: "middleware", conclusion: "failure", steps: [{ name: "Set up job", number: 1, conclusion: "success" }, { name: "Run pnpm install --frozen-lockfile", number: 5, conclusion: "success" },
    { name: "The Dependabot config is what the toolchain generates", number: 6, conclusion: "failure" }, { name: "Run pnpm run build", number: 7, conclusion: "skipped" }] },
  { id: 121_166_812_419, name: "python", conclusion: "success", steps: [{ name: "Set up job", number: 1, conclusion: "success" }] },
  { id: 121_166_918_201, name: "gate", conclusion: "failure", steps: [{ name: "Set up job", number: 1, conclusion: "success" }, { name: "Every job ran, and ran clean", number: 2, conclusion: "failure" }] },
] };

/**
 * A `gh` that answers the run and its jobs, and records each call.
 * @param answers what the run read and the jobs read answer with, each defaulting to the GitHub answer
 * @param answers.runs what the run read answers with
 * @param answers.jobs what the jobs read answers with
 */
function ghAnswering({ runs = RUNS, jobs = JOBS }: GhAnswers = {}) {
  const calls: string[][] = [];
  return { calls, gh: (arguments_: string[]) => { calls.push(arguments_); return JSON.stringify(arguments_[1].includes("/jobs") ? jobs : runs); } };
}

test("A11-264: the failing run is found by the merge group's commit, and every job of it that failed is listed with its first failing step", async () => {
  const { gh, calls } = ghAnswering();
  assert.deepEqual(readQueueFailure(URL, GROUPS[2], gh), { runId: LAST_RUN, runUrl: `https://github.com/${REPO}/actions/runs/${LAST_RUN}`, jobs: [
    { name: "middleware", step: "The Dependabot config is what the toolchain generates", detailsUrl: `https://github.com/${REPO}/actions/runs/${LAST_RUN}/job/121166812239` },
    { name: "gate", step: "Every job ran, and ran clean", detailsUrl: `https://github.com/${REPO}/actions/runs/${LAST_RUN}/job/121166918201` },
  ] });
  assert.deepEqual(calls, [["api", `repos/${REPO}/actions/runs?event=merge_group&head_sha=${GROUPS[2]}&per_page=100`], ["api", `repos/${REPO}/actions/runs/${LAST_RUN}/jobs?filter=latest&per_page=100`]]);
});

test("A11-264: a run that cannot be found, a commit that is no commit, an address that is no pull request and a refused read are null, never no failing job", async () => {
  assert.equal(readQueueFailure(URL, GROUPS[0], ghAnswering({ runs: { workflow_runs: [] } }).gh), null, "no run for that merge group");
  assert.equal(readQueueFailure(URL, GROUPS[2], ghAnswering({ runs: { message: "Not Found" } }).gh), null, "an answer of another shape");
  assert.equal(readQueueFailure(URL, GROUPS[2], ghAnswering({ jobs: { message: "Not Found" } }).gh), null, "jobs of another shape");
  const calls = ghAnswering();
  assert.equal(readQueueFailure(URL, "main", calls.gh), null, "a branch name is not a merge group's commit");
  assert.equal(readQueueFailure("https://github.com/a11ign/x/issues/3", GROUPS[2], calls.gh), null);
  assert.deepEqual(calls.calls, [], "and nothing was asked");
  assert.equal(readQueueFailure(URL, GROUPS[2], (arguments_) => { throw new GhFailureError(arguments_, { status: 1, stdout: "", stderr: "gh: HTTP 403\n" }); }), null);
});

test("A11-264: a run that did not fail has no failing job, and a job that timed out is one", async () => {
  const passed = { workflow_runs: [{ ...RUNS.workflow_runs[0], conclusion: "success" }] };
  assert.deepEqual(readQueueFailure(URL, GROUPS[2], ghAnswering({ runs: passed }).gh)?.jobs, [], "the removal came from a run that did not fail: nothing is named");
  const timedOut = { jobs: [{ id: 5, name: "suite", conclusion: "timed_out", steps: [{ name: "Run pnpm test", number: 3, conclusion: "cancelled" }] }, { id: 6, name: "lint", conclusion: "cancelled", steps: [] }] };
  assert.deepEqual(readQueueFailure(URL, GROUPS[2], ghAnswering({ jobs: timedOut }).gh)?.jobs.map(({ name, step }) => [name, step]), [["suite", null]], "a cancelled job is not a failure, and a job with no failing step has none named");
});
