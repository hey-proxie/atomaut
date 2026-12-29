import assert from "node:assert/strict";
import { test } from "node:test";

import { fakePluginDependencies } from "../../../src/plugins/fakes/dependencies.ts";
import { createCodeHost } from "../code-host/code-host.ts";
import type { AsyncGh } from "../index.types.ts";
import { MAX_RUNS, recentWorkflowRuns, workflowRunsArguments } from "./workflow-runs.ts";

const REPOSITORY = "a11ign/agent-org";

/** One run as `gh api repos/<repo>/actions/runs` prints it, the fields the reader ignores included: run 47565719930, measured on 2026-12-05. */
const STARTUP_FAILURE = {
  id: 47_565_719_930, name: "dependabot-auto", path: ".github/workflows/dependabot-auto.yml", event: "pull_request_target", status: "completed", conclusion: "startup_failure",
  html_url: "https://github.com/a11ign/agent-org/actions/runs/47565719930", created_at: "2026-12-05T20:29:45Z", head_branch: "admin/a11-534", check_suite_id: 128_618_233_760,
};
const RUNNING = { ...STARTUP_FAILURE, id: 7, path: ".github/workflows/ci.yml", name: "ci", event: "pull_request", status: "in_progress", conclusion: null, html_url: "https://github.com/a11ign/agent-org/actions/runs/7" };

const answering = (answer: unknown): AsyncGh => async () => JSON.stringify(answer);

/** A `gh` that is refused every read: GitHub answers 404. */
const refusedGh: AsyncGh = async () => { throw new Error("HTTP 404: Not Found"); };

test("A11-534: each run is read with its workflow's path and name, its event, its conclusion and when it was created, newest first as GitHub lists them", async () => {
  assert.deepEqual(await recentWorkflowRuns({ repository: REPOSITORY, limit: 100 }, answering({ total_count: 2, workflow_runs: [RUNNING, STARTUP_FAILURE] })), [
    { workflow: ".github/workflows/ci.yml", name: "ci", runId: 7, url: "https://github.com/a11ign/agent-org/actions/runs/7", event: "pull_request", conclusion: null, createdAt: Date.parse("2026-12-05T20:29:45Z") },
    { workflow: ".github/workflows/dependabot-auto.yml", name: "dependabot-auto", runId: 47_565_719_930, url: "https://github.com/a11ign/agent-org/actions/runs/47565719930", event: "pull_request_target", conclusion: "startup_failure", createdAt: Date.parse("2026-12-05T20:29:45Z") },
  ]);
  const emptyConclusion = await recentWorkflowRuns({ repository: REPOSITORY, limit: 100 }, answering({ workflow_runs: [{ ...RUNNING, conclusion: "" }] }));
  assert.equal(emptyConclusion?.[0]?.conclusion, null, "an empty conclusion is a run that has not ended");
  assert.deepEqual(await recentWorkflowRuns({ repository: REPOSITORY, limit: 100 }, answering({ total_count: 0, workflow_runs: [] })), [], "a repository with no runs has none");
});

test("A11-534: one page of the repository's runs is asked for, held to GitHub's page size", async () => {
  const calls: string[][] = [];
  await recentWorkflowRuns({ repository: REPOSITORY, limit: 30 }, async (arguments_) => { calls.push(arguments_); return JSON.stringify({ workflow_runs: [] }); });
  assert.deepEqual(calls, [["api", "repos/a11ign/agent-org/actions/runs?per_page=30"]]);
  assert.deepEqual([workflowRunsArguments({ repository: REPOSITORY, limit: 500 })[1], workflowRunsArguments({ repository: REPOSITORY, limit: 0 })[1]], [`repos/${REPOSITORY}/actions/runs?per_page=${MAX_RUNS}`, `repos/${REPOSITORY}/actions/runs?per_page=1`]);
});

test("A11-534: a refused gh, an answer that does not parse and one with no run list are null, never no runs", async () => {
  assert.equal(await recentWorkflowRuns({ repository: REPOSITORY, limit: 100 }, refusedGh), null);
  assert.equal(await recentWorkflowRuns({ repository: REPOSITORY, limit: 100 }, async () => "not json"), null);
  assert.equal(await recentWorkflowRuns({ repository: REPOSITORY, limit: 100 }, answering({ message: "Not Found" })), null);
});

test("A11-534: a run that lacks a field the board reads is left out, and the page's other runs are still read", async () => {
  for (const broken of [{ path: undefined }, { id: "47" }, { html_url: null }, { event: 3 }, { conclusion: 1 }, { created_at: "yesterday" }]) {
    const runs = await recentWorkflowRuns({ repository: REPOSITORY, limit: 100 }, answering({ workflow_runs: [RUNNING, { ...STARTUP_FAILURE, ...broken }, null] }));
    assert.deepEqual(runs?.map(({ runId }) => runId), [7], JSON.stringify(broken));
  }
});

test("A11-534: a run GitHub gives no name is named by its workflow's path", async () => {
  for (const name of [null, ""]) {
    const runs = await recentWorkflowRuns({ repository: REPOSITORY, limit: 100 }, answering({ workflow_runs: [{ ...STARTUP_FAILURE, name }] }));
    assert.equal(runs?.[0]?.name, ".github/workflows/dependabot-auto.yml");
  }
});

test("A11-534: the GitHub code host serves the read through its own gh, as a conditional read of the repository's runs", async () => {
  const asked: string[][] = [];
  const reply = `HTTP/2.0 200 OK\r\nEtag: "w1"\r\n\r\n${JSON.stringify({ workflow_runs: [STARTUP_FAILURE] })}`;
  const host = createCodeHost(fakePluginDependencies({ execAsync: async (_file, arguments_) => { asked.push([...arguments_]); return { status: 0, stdout: reply, stderr: "" }; } }));
  const listed = await host.recentWorkflowRuns(REPOSITORY, 100);
  assert.deepEqual(listed?.map(({ runId, conclusion }) => [runId, conclusion]), [[47_565_719_930, "startup_failure"]]);
  assert.equal(asked.at(-1)?.at(-1), "repos/a11ign/agent-org/actions/runs?per_page=100");
});

test("HEY-342: an event narrows the listing to the runs it started, and the code host passes it on", async () => {
  assert.equal(workflowRunsArguments({ repository: REPOSITORY, limit: 100, event: "schedule" })[1], `repos/${REPOSITORY}/actions/runs?per_page=100&event=schedule`);
  const asked: string[][] = [];
  const reply = `HTTP/2.0 200 OK\r\nEtag: "w2"\r\n\r\n${JSON.stringify({ workflow_runs: [] })}`;
  const host = createCodeHost(fakePluginDependencies({ execAsync: async (_file, arguments_) => { asked.push([...arguments_]); return { status: 0, stdout: reply, stderr: "" }; } }));
  await host.recentWorkflowRuns(REPOSITORY, 100, "schedule");
  assert.equal(asked.at(-1)?.at(-1), "repos/a11ign/agent-org/actions/runs?per_page=100&event=schedule");
});

test("HEY-556: a listed run carries the attempt it is on, and none when GitHub gives no positive integer", async () => {
  const given = [3, 0, "3", 1.5].map((run_attempt, index) => ({ ...RUNNING, id: index + 1, run_attempt }));
  const listed = await recentWorkflowRuns({ repository: REPOSITORY, limit: 100 }, answering({ workflow_runs: given }));
  assert.deepEqual(listed?.map(({ attempt }) => attempt), [3, undefined, undefined, undefined]);
});
