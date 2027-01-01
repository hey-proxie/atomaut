import assert from "node:assert/strict";
import { test } from "node:test";

import type { TestId, TestRun, TestStatus } from "../run/scoring/scoring.types.ts";
import { keyOf } from "../run/scoring/test-report.ts";
import { sortTests, unsteadyTests, withErrorLines } from "./sort-tests.ts";

const FILE = "a.test.ts";
const key = (title: string) => keyOf({ file: FILE, title });
const runOf = (results: Readonly<Record<string, TestStatus>>): TestRun => new Map(Object.entries(results).map(([title, status]) => [key(title), { file: FILE, title, name: title, status }]));
const titles = (tests: readonly TestId[]) => tests.map(({ title }) => title);

test("every row of the group table", () => {
  const merged = runOf({ fixed: "passed", added: "passed", unskipped: "passed", kept: "passed", broken: "failed", skipped: "skipped" });
  const base = runOf({ fixed: "failed", unskipped: "skipped", kept: "passed", broken: "passed", skipped: "passed", gone: "passed" });
  const sorted = sortTests({ merged, base, heldOutFiles: [FILE], unsteady: new Set() });
  assert.deepEqual(titles(sorted.targets), ["added", "fixed", "unskipped"]);
  assert.deepEqual(titles(sorted.guards), ["kept"]);
  assert.deepEqual(sorted.setAside.map(({ title, kind }) => [title, kind]), [["broken", "failed"], ["skipped", "skipped"]]);
});

test("an unsteady test is set aside, also one the merged solution's first run did not report", () => {
  const first = { merged: runOf({ steady: "passed", flips: "passed" }), base: runOf({ steady: "passed", flips: "passed", late: "failed" }) };
  const second = { merged: runOf({ steady: "passed", flips: "failed", late: "passed" }), base: first.base };
  const unsteady = unsteadyTests(first, second);
  assert.deepEqual(unsteady, new Set([key("flips"), key("late")]));
  const sorted = sortTests({ ...first, heldOutFiles: [], unsteady });
  assert.deepEqual(titles(sorted.guards), ["steady"]);
  assert.deepEqual(sorted.setAside.map(({ title, kind }) => [title, kind]), [["flips", "unsteady"], ["late", "unsteady"]]);
});

test("a change on the base alone is unsteady too", () => {
  const first = { merged: runOf({ one: "passed" }), base: runOf({ one: "failed" }) };
  assert.deepEqual(unsteadyTests(first, { merged: first.merged, base: runOf({ one: "passed" }) }), new Set([key("one")]));
  assert.deepEqual(unsteadyTests(first, first), new Set());
});

test("a set-aside test keeps the error line of the first run that has one, and a test with none keeps none", () => {
  const failing = (title: string, error?: string): TestRun => new Map([[key(title), { file: FILE, title, name: title, status: "failed", ...(error !== undefined && { error }) }]]);
  const sorted = sortTests({ merged: runOf({ flips: "passed", broken: "failed" }), base: runOf({}), heldOutFiles: [], unsteady: new Set([key("flips")]) });
  const runs = [failing("broken", "first"), failing("flips"), failing("flips", "second"), failing("broken", "later")];
  assert.deepEqual(withErrorLines(sorted, runs).setAside.map(({ title, error }) => [title, error]), [["broken", "first"], ["flips", "second"]]);
  assert.deepEqual(withErrorLines(sorted, []).setAside, sorted.setAside);
});

test("a held-out file the merged solution reports no test of is set aside as a whole", () => {
  const sorted = sortTests({ merged: runOf({ kept: "passed" }), base: runOf({}), heldOutFiles: [FILE, "silent.test.ts"], unsteady: new Set() });
  assert.deepEqual(sorted.setAside, [{ file: "silent.test.ts", title: "", kind: "failed" }]);
  assert.deepEqual([titles(sorted.targets), titles(sorted.guards)], [["kept"], []]);
});
