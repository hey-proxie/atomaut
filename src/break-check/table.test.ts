/** HEY-439: the Markdown break-check prints */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Outcome, Tried } from "./index.types.ts";
import { reportOf, resultWords } from "./table.ts";

const GB = 1024 ** 3;
const words = (outcome: Outcome): string | null => resultWords(outcome, 4 * GB);
const tried = (outcome: Outcome): Tried => ({ fault: { file: "src/a.ts", line: 3, words: "drop `a` from `||`", start: 0, end: 1, text: "" }, outcome });

test("HEY-439: each result has its words, and a catch by a failing test has none", () => {
  assert.equal(words({ kind: "caught" }), null);
  assert.equal(words({ kind: "limit", limit: "memory", limitMs: 9000 }), "caught (memory limit, 4.0 GB)");
  assert.equal(words({ kind: "limit", limit: "time", limitMs: 12_040 }), "caught (time limit, 12 s)");
  assert.equal(words({ kind: "not-caught", isSkipped: true }), "NOT CAUGHT (a test was skipped with it)");
  assert.equal(words({ kind: "partial", ran: 8, of: 40, isSkipped: false }), "NOT CAUGHT by 8 of 40 test files");
  assert.equal(words({ kind: "no-test" }), "NO TEST");
  assert.equal(words({ kind: "not-run", why: "the host was busy" }), "NOT RUN: the host was busy");
});

test("HEY-439: the table has a row for each fault no failing test caught, pipes escaped, and the last line counts", () => {
  const results = { tried: [tried({ kind: "caught" }), tried({ kind: "not-caught", isSkipped: false }), tried({ kind: "not-run", why: "x" })], alreadyFailing: ["t"], problems: [] };
  const report = reportOf(results, 4 * GB, []);
  assert.ok(report.includes("| src/a.ts:3 | drop `a` from `\\|\\|` | NOT CAUGHT |"));
  assert.equal(report.split("\n").filter((line) => line.startsWith("| src/")).length, 2);
  assert.ok(report.startsWith("Left out, failing with no fault: t"));
  assert.ok(report.endsWith("break-check: 3 faults, 2 tried, 1 caught, 1 not caught, 1 not reached."));
});
