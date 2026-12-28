/** HEY-439: the Markdown break-check prints */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Outcome, Tried } from "./index.types.ts";
import { progressWords, reportOf, resultWords, stoppedWords } from "./table.ts";

const GB = 1024 ** 3;
const words = (outcome: Outcome): string | null => resultWords(outcome, 4 * GB);
const tried = (outcome: Outcome): Tried => ({ fault: { file: "src/a.ts", line: 3, words: "drop `a` from `||`", start: 0, end: 1, text: "" }, outcome });

test("HEY-439: each result has its words, and a catch by a failing test has none", () => {
  assert.equal(words({ kind: "caught" }), null);
  assert.equal(words({ kind: "limit", limit: "memory", limitMs: 9000 }), "caught (memory limit, 4.0 GB)");
  assert.equal(words({ kind: "limit", limit: "time", limitMs: 12_040 }), "caught (time limit, 12 s)");
  assert.equal(words({ kind: "not-caught", isSkipped: true }), "NOT CAUGHT (a test was skipped with it)");
  assert.equal(words({ kind: "partial", ran: 8, of: 40, isSkipped: false, unverdicted: 0 }), "NOT CAUGHT by 8 of 40 test files");
  assert.equal(words({ kind: "partial", ran: 8, of: 40, isSkipped: true, unverdicted: 2 }), "NOT CAUGHT by 8 of 40 test files (a test was skipped with it) (2 of the test files this change adds or changes gave no verdict)");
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

const named = (words: string, outcome: Outcome): Tried => ({ fault: { ...tried(outcome).fault, words }, outcome });

test("HEY-489: progress says what is done, under way and left, and a stopped run how to go on", () => {
  assert.equal(progressWords(12, 28, 4), "break-check: 12 of 28 done, 4 under way, 12 left");
  assert.equal(progressWords(27, 28, 4), "break-check: 27 of 28 done, 1 under way, 0 left");
  assert.equal(stoppedWords({ done: 16, total: 28, isFresh: false }), "Stopped: 16 of 28 done, 12 left. Run the same command again to go on.");
  assert.equal(stoppedWords({ done: 1, total: 2, isFresh: true }), "Stopped: 1 of 2 done, 1 left. Run the same command again, without `--fresh`, to go on.");
});

test("HEY-489: with the worker's own faults a caught one has a row, with its exit code where that decided, and a name of two lines stays in its cell", () => {
  const results = { tried: [named("by a test", { kind: "caught" }), named("by\nexit", { kind: "caught", exit: 1 })], alreadyFailing: [], problems: [], isEveryRow: true };
  const report = reportOf(results, 4 * GB, []);
  assert.ok(report.includes("| src/a.ts:3 | by a test | caught |"));
  assert.ok(report.includes("| src/a.ts:3 | by exit | caught (exit 1) |"));
});

test("HEY-505: a command that cannot run puts its reason first, then what it printed and the notes, with no table and no counts", () => {
  const results = { tried: [], alreadyFailing: [], problems: [], broken: { why: "it failed", tail: "a\nb" } };
  assert.equal(reportOf(results, 4 * GB, ["A note."]), "break-check: no fault was tried: it failed.\nThe last lines it printed:\n\n```\na\nb\n```\nA note.");
  assert.equal(reportOf({ ...results, broken: { why: "it failed", tail: "" } }, 4 * GB, []), "break-check: no fault was tried: it failed.\nIt printed nothing.");
});
