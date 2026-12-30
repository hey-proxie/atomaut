/** HEY-439: the runs at once, from the share and the memory limit */
import assert from "node:assert/strict";
import { test } from "node:test";

import { grantedOf, isInsideBudget } from "../../suite-slots/leased-start.ts";
import { requestOf } from "../../ticket-mode/jobserver/budget-arguments.ts";
import { budgetArguments, copyShare, jobsFor } from "./share.ts";

const GB = 1024 ** 3;

test("HEY-439: inside a budget run, the jobs it gave, no more than its memory holds of what each needs, and at least one", () => {
  assert.equal(jobsFor({ ATOMAUT_BUDGET_JOBS: "4", ATOMAUT_BUDGET_MEMORY: String(16 * GB) }, 4 * GB), 4);
  assert.equal(jobsFor({ ATOMAUT_BUDGET_JOBS: "8", ATOMAUT_BUDGET_MEMORY: String(3 * GB) }, 4 * GB), 2);
  assert.equal(jobsFor({ ATOMAUT_BUDGET_JOBS: "3", ATOMAUT_BUDGET_MEMORY: String(1 * GB) }, 4 * GB), 1);
  assert.equal(isInsideBudget({ ATOMAUT_BUDGET_RUN: "1:x" }), true);
  assert.equal(isInsideBudget({ ATOMAUT_BUDGET_JOBS: "1" }), true);
});

test("HEY-439: outside one, a budget run is asked for four times what a run needs, and with none to be had it is one job", () => {
  assert.equal(isInsideBudget({}), false);
  assert.equal(jobsFor({}, 4 * GB), 1);
  assert.deepEqual(budgetArguments(4 * GB, ["node", "x"]), ["budget", "run", "--name=break-check", "--elastic", "--own-jobs", "--jobs=4", "--min-jobs=1", `--memory=${6 * GB}`, "--", "node", "x"]);
});

test("HEY-439: a stop asked while waiting for a share ends it, and nothing runs without one", () => {
  const seen = { code: 1, isStopped: false, isBusy: false, isGranted: false };
  assert.deepEqual(grantedOf({ ...seen, isStopped: true }), { kind: "ran", code: 130 });
  assert.deepEqual(grantedOf({ ...seen, isStopped: true, isGranted: true }), { kind: "ran", code: 1 });
  assert.deepEqual(grantedOf({ ...seen, isBusy: true }), { kind: "busy" });
  assert.deepEqual(grantedOf(seen), { kind: "refused" });
});

test("HEY-489: a form that asks for more than four gets as many as its share holds, and the selector's stays at four", () => {
  const share = { ATOMAUT_BUDGET_JOBS: "12", ATOMAUT_BUDGET_MEMORY: String(64 * GB) };
  assert.equal(jobsFor(share, 4 * GB, 12), 12);
  assert.equal(jobsFor(share, 4 * GB, 7), 7);
  assert.equal(jobsFor(share, 4 * GB), 4);
  assert.deepEqual(budgetArguments(4 * GB, ["x"], 8), ["budget", "run", "--name=break-check", "--elastic", "--own-jobs", "--jobs=8", "--min-jobs=1", `--memory=${12 * GB}`, "--", "x"]);
});

test("HEY-501: each copy has an equal part of the cores held: its quota, and the jobs it is told", () => {
  const shares = [["4", 4], ["8", 2], ["5", 2], ["2", 4]] as const;
  const given = shares.map(([held, copies]) => {
    const { quotaPercent, told } = copyShare({ ATOMAUT_BUDGET_JOBS: held }, copies);
    return [quotaPercent, told.ATOMAUT_BUDGET_JOBS, told.PYTHON_CPU_COUNT];
  });
  assert.deepEqual(given, [[100, "1", "1"], [400, "4", "4"], [250, "2", "2"], [50, "1", "1"]]);
  assert.deepEqual(copyShare({}, 1), { quotaPercent: 100, told: { ATOMAUT_BUDGET_JOBS: "1", PYTHON_CPU_COUNT: "1" } });
});

test("HEY-501: a PYTHON_CPU_COUNT that budget run set is replaced by the copy's share, and a caller's own is left", () => {
  assert.equal(copyShare({ ATOMAUT_BUDGET_JOBS: "8", PYTHON_CPU_COUNT: "8" }, 2).told.PYTHON_CPU_COUNT, "4");
  assert.deepEqual(copyShare({ ATOMAUT_BUDGET_JOBS: "8", PYTHON_CPU_COUNT: "3" }, 2).told, { ATOMAUT_BUDGET_JOBS: "4" });
});

test("HEY-508: the lease break-check asks for is elastic, and budget takes the arguments", () => {
  const request = requestOf(budgetArguments(4 * GB, ["node", "x"]).slice(1));
  assert.ok(typeof request !== "string", String(request));
  assert.deepEqual([request.elastic, request.jobs, request.minJobs, request.memoryBytes], [true, 4, 1, 6 * GB]);
});
