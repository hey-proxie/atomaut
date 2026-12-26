// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `gh` is a stub that answers from a table of runs and records each call: no network, and no run is touched
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakePluginDependencies } from "../../../src/plugins/fakes/dependencies.ts";
import { createCodeHost } from "../code-host/code-host.ts";
import { GhFailure } from "../gh.ts";
import type { AsyncGh } from "../index.types.ts";
import { readWorkflowStanding } from "./workflow-standing.ts";

const REPOSITORY = "owner/repo";
const RUNS = `repos/${REPOSITORY}/actions/workflows/release.yml/runs?branch=trunk&per_page=100`;
const JOBS = (runId: number) => `repos/${REPOSITORY}/actions/runs/${runId}/jobs?filter=latest&per_page=100`;

/** Run `id`, created at minute `id`, of `event`, ended `conclusion`. */
const run = (id: number, conclusion: string | null, event = "push") => ({
  id, conclusion, event, html_url: `https://github.com/${REPOSITORY}/actions/runs/${id}`, created_at: `2026-12-22T23:${String(id).padStart(2, "0")}:00Z`,
});
const at = (id: number): number => Date.parse(run(id, null).created_at);

const refusal = (status: number): GhFailure => new GhFailure(["api"], { status: 1, stdout: "", stderr: `gh: refused (HTTP ${status})\n` });

const failedJob = (runId: number) => ({ name: "release / version", step: null, detailsUrl: `https://github.com/${REPOSITORY}/actions/runs/${runId}/job/6` });
const read = (runs: unknown, asked?: string[]) => readWorkflowStanding(REPOSITORY, "release.yml", ghOver(runs, asked));

/** A `gh` of a repository whose default branch is `trunk`, answering the workflow's runs with `runs` (newest first) and each run's jobs with one failed job and one that passed; every path asked is added to `asked`. */
/**
 * A `gh` that answers no jobs for the failed run, so its jobs cannot be read.
 * @param arguments_ the `gh` argv
 */
const noJobsGh: AsyncGh = async (arguments_) => ((arguments_.at(-1) ?? "").includes("/jobs?") ? "{}" : ghOver([run(1, "failure")])(arguments_));

function ghOver(runs: unknown, asked: string[] = []): AsyncGh {
  return async (arguments_) => {
    const path = arguments_.at(-1) ?? "";
    asked.push(path);
    if (path === `repos/${REPOSITORY}`) return JSON.stringify({ default_branch: "trunk" });
    if (path === RUNS) {
      if (Error.isError(runs)) throw runs;
      return JSON.stringify({ workflow_runs: runs });
    }
    return JSON.stringify({ jobs: [{ id: 5, name: "consumer-check", conclusion: "success" }, { id: 6, name: "release / version", conclusion: "failure", steps: [] }] });
  };
}

test("HEY-303: the failures since the last green run are the standing, with the newest run's failed jobs", async () => {
  const asked: string[] = [];
  assert.deepEqual(await read([run(4, "timed_out"), run(3, "failure"), run(2, "success"), run(1, "failure")], asked),
    { kind: "failed", runId: 4, runUrl: run(4, null).html_url, since: at(3), streak: 2, jobs: [failedJob(4)] });
  assert.deepEqual(asked, [`repos/${REPOSITORY}`, RUNS, JOBS(4)]);
});

test("HEY-303: a cancelled, skipped, neutral, unfinished or startup_failure run says nothing", async () => {
  const silent = [run(7, null), run(6, "cancelled"), run(5, "skipped"), run(4, "neutral"), run(3, "startup_failure")];
  const standing = await read([...silent, run(2, "failure"), run(1, "success")]);
  assert.deepEqual([standing?.kind, standing?.kind === "failed" && standing.streak], ["failed", 1]);
  assert.deepEqual(await read(silent), { kind: "none" });
});

test("HEY-303: a failed run rerun to green counts as green, and no jobs are read", async () => {
  const asked: string[] = [];
  assert.deepEqual(await read([run(2, "success"), run(1, "failure")], asked), { kind: "green", runId: 2 });
  assert.equal(asked.length, 2);
  assert.deepEqual(await read([run(2, "success", "workflow_dispatch")]), { kind: "green", runId: 2 });
});

test("HEY-303: a failed run that is being re-run, or whose re-run was cancelled, is not read as the green run before it", async () => {
  await Promise.all([null, "cancelled"].map(assertUnsettledRerun));
  assert.deepEqual(await read([{ ...run(2, null, "pull_request"), run_attempt: 2 }, run(1, "success")]), { kind: "green", runId: 1 });
});

/** Assert what is read while the re-run of run 2 stands at `conclusion`. */
async function assertUnsettledRerun(conclusion: string | null): Promise<void> {
  const rerun = { ...run(2, conclusion), run_attempt: 2 };
  assert.equal(await read([rerun, run(1, "success")]), null, "after a green run");
  assert.equal(await read([rerun]), null, "with no other run");
  const afterFailure = await read([rerun, run(1, "failure")]);
  assert.equal(afterFailure?.kind, "failed", "after a failed run");
  assert.deepEqual(await read([run(3, "success"), rerun]), { kind: "green", runId: 3 }, "before a newer green run");
}

test("HEY-303: a pull request's run never says, and another event's success does not release", async () => {
  const standing = await read([run(5, "success", "pull_request"), run(4, "success", "schedule"), run(3, "failure", "schedule"), run(2, "failure", "pull_request_target"), run(1, "success")]);
  assert.deepEqual([standing?.kind, standing?.kind === "failed" && standing.runId, standing?.kind === "failed" && standing.streak], ["failed", 3, 1]);
  assert.deepEqual(await read([run(2, "failure", "pull_request"), run(1, "success")]), { kind: "green", runId: 1 });
});

test("HEY-303: a page with no green run counts from its oldest failure", async () => {
  const standing = await read([run(3, "failure"), run(2, "cancelled"), run(1, "failure")]);
  assert.deepEqual(standing?.kind === "failed" && [standing.since, standing.streak], [at(1), 2]);
});

test("HEY-303: a 404 for the workflow is none, and a refused read or an answer of another shape is null", async () => {
  assert.deepEqual(await read(refusal(404)), { kind: "none" });
  assert.equal(await read(refusal(502)), null);
  assert.equal(await read("not a list"), null);
  assert.equal(await read([{ id: "1" }]), null);
  assert.equal(await readWorkflowStanding(REPOSITORY, "release.yml", async () => { throw refusal(404); }), null, "a repository it cannot read is not a missing workflow");
  assert.equal(await readWorkflowStanding(REPOSITORY, "release.yml", noJobsGh), null);
});

test("HEY-303: the GitHub code host serves the read through its own gh", async () => {
  const host = createCodeHost(fakePluginDependencies({ execAsync: async (_file, arguments_) => {
    const body = await ghOver([run(2, "success")])([...arguments_]);
    return { status: 0, stdout: `HTTP/2.0 200 OK\r\n\r\n${body}`, stderr: "" };
  } }));
  assert.deepEqual(await host.readWorkflowStanding!(REPOSITORY, "release.yml"), { kind: "green", runId: 2 });
});
