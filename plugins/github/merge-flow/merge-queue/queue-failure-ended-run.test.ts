/**
 * HEY-680: a run ended at its first failure, as GitHub answered for the trials of the toolchain's `end-run` action. The run and the job that failed both read `cancelled`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { readQueueFailure, readQueueFailureAsync } from "./queue-failure.ts";

const REPO = "hey-proxie/toolchain";
const URL_OF_PULL = `https://github.com/${REPO}/pull/111`;
const GROUP = "56580039472c31e42423c3e92b797b511073e8cb";
const RUN_ID = 53_158_747_641;
const VERDICT = "Run hey-proxie/toolchain/actions/run-verdict@";

const answer = (name: string): string => readFileSync(new URL(`ended-run.fixtures/${name}.json`, import.meta.url), "utf8");

/** The (job, step) pairs the board names for `jobs`, a run concluded `conclusion` with `annotations`, read without and with holding the process still: both readings must agree. */
async function namedIn(jobs: string, conclusion?: string, annotations?: string): Promise<(string | null)[][]> {
  const held = readQueueFailure(URL_OF_PULL, GROUP, ghOf(jobs, conclusion, annotations).gh);
  const awaited = await readQueueFailureAsync(URL_OF_PULL, GROUP, ghOf(jobs, conclusion, annotations).async);
  assert.deepEqual(awaited, held);
  return (held?.jobs ?? []).map(({ name, step }) => [name, step]);
}

/**
 * A `gh` that answers a merge group with one run that concluded `conclusion`, its jobs with `jobs` and every job's annotations with `annotations`.
 * @param jobs what the jobs read answers
 * @param conclusion how the run concluded
 * @param annotations what an annotations read answers
 */
function ghOf(jobs: string, conclusion = "cancelled", annotations = "[]") {
  const calls: string[] = [];
  const runs = JSON.stringify({ workflow_runs: [{ id: RUN_ID, html_url: `https://github.com/${REPO}/actions/runs/${RUN_ID}`, conclusion }] });
  const gh = (arguments_: string[]): string => {
    calls.push(arguments_[1]);
    if (arguments_[1].includes("/annotations")) return annotations;
    return arguments_[1].includes("/jobs") ? jobs : runs;
  };
  return { calls, gh, async: async (arguments_: string[]) => gh(arguments_) };
}

test("HEY-680: a run ended for a failed job names that job and its own step, and not the jobs the cancel stopped", async () => {
  const [failed, gate, ...others] = await namedIn(answer("jobs-t1-a-job-failed"));
  assert.deepEqual(failed, ["fails", "Run sleep 20 && exit 1"]);
  assert.equal(gate[0], "gate");
  assert.ok(gate[1]?.startsWith(VERDICT), "the gate's own step is its verdict");
  assert.deepEqual(others, []);
});

test("HEY-680: a run ended for a time limit names the step the limit cut, not the step that reported it", async () => {
  const [limited, gate, ...others] = await namedIn(answer("jobs-t2-a-job-hit-its-limit"));
  assert.deepEqual(limited, ["limited", "Run sleep 200"]);
  assert.equal(gate[0], "gate");
  assert.deepEqual(others, []);
});

test("HEY-680: a run a newer one replaced names nothing, although its gate failed", async () => {
  assert.deepEqual(await namedIn(answer("jobs-t3-a-run-replaced")), []);
});

test("HEY-680: a job whose end-run step the cancel cut is found by the annotation that step wrote, and only such a job's are read", async () => {
  const jobs = answer("jobs-a-mark-cut-by-the-cancel");
  const named = await namedIn(jobs, "cancelled", answer("annotations-a-mark-cut-by-the-cancel"));
  assert.deepEqual(named.map(([name]) => name), ["changeset / changeset", "changeset-failed", "gate"]);
  assert.deepEqual(named[1], ["changeset-failed", null]);
  const without = await namedIn(jobs, "failure");
  assert.deepEqual(without.map(([name]) => name), ["changeset / changeset", "gate"], "no mark in the annotations: a job the cancel stopped");
  const { gh, calls } = ghOf(jobs);
  readQueueFailure(URL_OF_PULL, GROUP, gh);
  const awaited = ghOf(jobs);
  await readQueueFailureAsync(URL_OF_PULL, GROUP, awaited.async);
  for (const asked of [calls, awaited.calls]) assert.deepEqual(asked.filter((call) => call.includes("/annotations")), [`repos/${REPO}/check-runs/164617851638/annotations`]);
});

test("HEY-680: in a cancelled run no annotation of a job with no step is read, and a run nothing failed in names nothing", async () => {
  const jobs = JSON.stringify({ jobs: [{ id: 1, name: "waits", conclusion: "cancelled", steps: [] }] });
  const { async, calls } = ghOf(jobs);
  assert.deepEqual(await readQueueFailureAsync(URL_OF_PULL, GROUP, async), { runId: RUN_ID, runUrl: `https://github.com/${REPO}/actions/runs/${RUN_ID}`, jobs: [] });
  assert.equal(calls.length, 2, "the runs and the jobs");
});

test("HEY-680: a job that failed before the cancel, as beside a must-finish job, is named in a cancelled run", async () => {
  const steps = [{ name: "Run pnpm test", number: 2, conclusion: "failure" }, { name: "Run hey-proxie/toolchain/actions/end-run@0dd8c87", number: 3, conclusion: "success" }];
  const jobs = JSON.stringify({ jobs: [{ id: 1, name: "unit", conclusion: "failure", steps }] });
  assert.deepEqual(await namedIn(jobs), [["unit", "Run pnpm test"]]);
});

test("HEY-680: a gate that failed over a run somebody cancelled names nothing", async () => {
  const jobs = JSON.stringify({ jobs: [{ id: 1, name: "gate", conclusion: "failure", steps: [{ name: "Every job ran", number: 2, conclusion: "failure" }] }] });
  assert.deepEqual(await namedIn(jobs), []);
});

const END_RUN = "Run hey-proxie/toolchain/actions/end-run@0dd8c87";

/** One step of a job: the step `number`, called `name`, concluded `conclusion`. */
const step = (number: number, conclusion: string, name?: string) => ({ number, conclusion, name });

test("HEY-680: only a cancelled job is asked about its annotations, and a job or step the answer does not name is passed over", async () => {
  const jobs = JSON.stringify({ jobs: [
    { id: 1, name: "passed", conclusion: "success", steps: [step(1, "cancelled", END_RUN)] },
    { id: 2, name: "waits", conclusion: "cancelled", steps: [step(1, "cancelled")] },
    { name: "no id", conclusion: "failure", steps: [] },
    { id: 4, conclusion: "failure", steps: [] },
    { id: 5, name: "allowed to fail", conclusion: "success", steps: [step(1, "failure", "Run lint")] },
  ] });
  const { gh, calls } = ghOf(jobs, "failure");
  assert.deepEqual(readQueueFailure(URL_OF_PULL, GROUP, gh)?.jobs, []);
  assert.deepEqual(calls.filter((call) => call.includes("/annotations")), []);
});

test("HEY-680: a job's own failed step is named before one the cancel cut, and end-run's step only where no other failed", async () => {
  const jobs = JSON.stringify({ jobs: [
    { id: 1, name: "unit", conclusion: "cancelled", steps: [step(1, "failure", "Run pnpm test"), step(2, "cancelled", "Run upload"), step(3, "failure", END_RUN)] },
    { id: 2, name: "changeset-failed", conclusion: "failure", steps: [step(1, "failure", END_RUN)] },
  ] });
  assert.deepEqual(await namedIn(jobs), [["unit", "Run pnpm test"], ["changeset-failed", END_RUN]]);
});

/** One run of a merge group: the run `id`, concluded `conclusion`. */
const listedRun = (id: number, conclusion: string) => ({ id, html_url: `https://github.com/${REPO}/actions/runs/${id}`, conclusion });

test("HEY-680: the failure is listed under the first run that is part of it, not under one somebody only cancelled", () => {
  const runs = JSON.stringify({ workflow_runs: [listedRun(1, "cancelled"), listedRun(2, "failure")] });
  const gh = (arguments_: string[]): string => (arguments_[1].includes("/jobs") ? JSON.stringify({ jobs: [] }) : runs);
  assert.equal(readQueueFailure(URL_OF_PULL, GROUP, gh)?.runId, 2);
});
