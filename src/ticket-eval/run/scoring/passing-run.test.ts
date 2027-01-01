/**
 * The scoring rule on made-up reports, with no sandbox, so a runner that cannot make one still proves it: the right solution passes, the untouched code fails, and no wrong solution gets through
 * because a test was set aside.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { sortTests } from "../../calibrate/sort-tests.ts";
import { isPassingRun } from "./passing-run.ts";
import type { TestRun, TestStatus } from "./scoring.types.ts";
import { parseTestReport } from "./test-report.ts";

const reportOf = (results: Readonly<Record<string, TestStatus>>): TestRun => parseTestReport(JSON.stringify({
  tests: Object.entries(results).map(([fullName, status]) => ({ testPath: "sum.test.mjs", fullName, status: { passed: "pass", failed: "fail", skipped: "skip" }[status] })),
})) as TestRun;

const MERGED = reportOf({ "sum adds": "passed", "double doubles": "passed", "needs the host": "failed" });
const BASE = reportOf({ "sum adds": "failed", "double doubles": "passed", "needs the host": "failed" });
const SCORING = sortTests({ merged: MERGED, base: BASE, heldOutFiles: ["sum.test.mjs"], unsteady: new Set() });

test("the merged solution passes and the untouched base fails, although a test is set aside", () => {
  assert.equal(SCORING.setAside.length, 1);
  assert.equal(isPassingRun(SCORING, MERGED), true);
  assert.equal(isPassingRun(SCORING, BASE), false);
});

test("a solution that leaves a target failing or breaks a guard does not pass", () => {
  assert.equal(isPassingRun(SCORING, reportOf({ "sum adds": "failed", "double doubles": "passed" })), false);
  assert.equal(isPassingRun(SCORING, reportOf({ "sum adds": "passed", "double doubles": "failed" })), false);
});

const wholeReport = (status: string, unhandledErrors: readonly object[]) => parseTestReport(JSON.stringify({
  tests: [{ testPath: "sum.test.mjs", fullName: "sum adds", status: "pass" }], files: [{ testPath: "sum.test.mjs", status }], unhandledErrors,
}));

test("a file that failed as a whole, or an error outside any test, does not pass although every test did", () => {
  const expected = { targets: [{ file: "sum.test.mjs", title: "sum adds" }], guards: [], cleanFiles: ["", "sum.test.mjs"] };
  assert.equal(isPassingRun(expected, wholeReport("pass", [])), true);
  assert.equal(isPassingRun(expected, wholeReport("fail", [])), false);
  assert.equal(isPassingRun(expected, wholeReport("pass", [{ message: "late" }])), false);
});

test("a target or guard that is skipped, missing or in a run with no report does not pass", () => {
  assert.equal(isPassingRun(SCORING, reportOf({ "sum adds": "skipped", "double doubles": "passed" })), false);
  assert.equal(isPassingRun(SCORING, reportOf({ "sum adds": "passed" })), false);
  assert.equal(isPassingRun(SCORING, null), false);
});
