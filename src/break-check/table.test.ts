/** HEY-439: the Markdown break-check prints */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Choice } from "./faults/chosen-faults.types.ts";
import type { Outcome, Tried } from "./index.types.ts";
import { progressWords, reportOf, resultWords, stoppedWords } from "./table.ts";

const GB = 1024 ** 3;
const words = (outcome: Outcome): string | null => resultWords(outcome, 4 * GB);
const tried = (outcome: Outcome): Tried => ({ fault: { file: "src/a.ts", line: 3, words: "drop `a` from `||`", start: 0, end: 1, text: "" }, outcome });

test("HEY-439: each result has its words, and a catch by a failing test has none", () => {
  assert.equal(words({ kind: "caught" }), null);
  assert.equal(words({ kind: "limit", limit: "memory", limitMs: 9000 }), "caught (memory limit, 4.0 GB)");
  assert.equal(words({ kind: "limit", limit: "time", limitMs: 12_040 }), "caught (time limit, 12 s)");
  assert.equal(words({ kind: "not-caught", isSkipped: true, already: { names: [], unnamed: 0 } }), "NOT CAUGHT (a test was skipped with it)");
  assert.equal(words({ kind: "partial", ran: 8, of: 40, isSkipped: false, unverdicted: 0, already: { names: [], unnamed: 0 } }), "NOT CAUGHT by 8 of 40 test files");
  assert.equal(words({ kind: "partial", ran: 8, of: 40, isSkipped: true, unverdicted: 2, already: { names: [], unnamed: 0 } }), "NOT CAUGHT by 8 of 40 test files (a test was skipped with it) (2 of the test files this change adds or changes gave no verdict)");
  assert.equal(words({ kind: "no-test" }), "NO TEST");
  assert.equal(words({ kind: "not-run", why: "the host was busy" }), "NOT RUN: the host was busy");
});

test("HEY-439: the table has a row for each fault no failing test caught, pipes escaped, and the last line counts", () => {
  const results = { tried: [tried({ kind: "caught" }), tried({ kind: "not-caught", isSkipped: false, already: { names: [], unnamed: 0 } }), tried({ kind: "not-run", why: "x" })], alreadyFailing: ["t"], problems: [] };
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

const wait = (files: string[], waitedS: number, overS: number) => ({ files, waitedMs: waitedS * 1000, overMs: overS * 1000 });

/** The line about waiting in a report of runs that waited as `waits` say. */
const waitLine = (waits: ReturnType<typeof wait>[]): string | undefined =>
  reportOf({ tried: [], alreadyFailing: [], problems: [], waits }, 4 * GB, []).split("\n").find((line) => line.startsWith("Tests mostly wait"));

test("HEY-533: the report says in one line which test files mostly wait, and how long, the three longest first", () => {
  const waits = [wait(["src/b.test.ts", "src/c.test.ts"], 30, 33), wait(["src/a.test.ts"], 41, 42), wait(["d"], 5, 5), wait(["e"], 4, 4), wait(["f"], 3, 3)];
  assert.equal(waitLine(waits), "Tests mostly wait (95% of their time), and more cores do not make them faster: src/a.test.ts (41 s of 42 s); src/b.test.ts, src/c.test.ts (30 s of 33 s); d (5 s of 5 s); and 2 more runs. Use a fake clock, or wait for the event itself.");
});

test("HEY-533: the line stands above the table, a command given whole is the test command, and just under half there is none", () => {
  const report = reportOf({ tried: [tried({ kind: "not-caught", isSkipped: false, already: { names: [], unnamed: 0 } })], alreadyFailing: [], problems: [], waits: [wait(["the test command"], 5, 10)] }, 4 * GB, []);
  assert.match(report, /^Tests mostly wait \(50% of their time\).*the test command \(5 s of 10 s\)\. .*\n\| Where/);
  assert.equal(waitLine([wait(["a"], 4.9, 10)]), undefined);
  assert.equal(waitLine([]), undefined);
});

const left = (count: number) => Array.from({ length: count }, (_, start) => ({ ...tried({ kind: "caught" }).fault, words: `left ${start}`, start }));
const chosenResults = (choice: Choice) => ({ tried: [tried({ kind: "not-caught", isSkipped: false, already: { names: [], unnamed: 0 } }), tried({ kind: "not-run", why: "x" })], alreadyFailing: [], problems: [], choice });
const chosenReport = (choice: Choice): string => reportOf(chosenResults(choice), 4 * GB, []);

test("HEY-575: a line above the table says how many faults there were, how many were chosen and how, and the last line has both numbers", () => {
  const report = chosenReport({ total: 4, files: 2, filesLeft: 0, isByLines: true, notChosen: left(2) });
  assert.ok(report.startsWith("4 faults can be made in 2 changed files. 2 were chosen, the most a run tries here: one for each file, the rest by how many lines of it changed. The choice is the same for the same change, and it is complete: the other 2 need no run.\n\n| Where |"), report);
  assert.ok(report.endsWith("break-check: 4 faults, 2 chosen, 1 tried, 0 caught, 1 not caught, 1 not reached."), report);
  assert.ok(!report.includes("not chosen"), "the change's own faults that were not chosen get no row");
});

test("HEY-575: with more files than the limit the line says how many got none", () => {
  assert.ok(chosenReport({ total: 9, files: 5, filesLeft: 3, isByLines: true, notChosen: left(7) }).includes(": one for each of the 2 files with the most changed lines, so 3 files got none."));
  assert.ok(chosenReport({ total: 3, files: 2, filesLeft: 1, isByLines: true, notChosen: left(2) }).includes("1 was chosen, the most a run tries here: one for the file with the most changed lines, so 1 file got none."));
});

test("HEY-575: of a faults file the line speaks of its faults, and the table names each that was not chosen", () => {
  const report = reportOf({ ...chosenResults({ total: 4, files: 1, filesLeft: 0, isByLines: false, notChosen: left(2) }), isEveryRow: true }, 4 * GB, []);
  assert.ok(report.startsWith("4 faults are in the faults file, in 1 file. 2 were chosen, the most a run tries here: one for each file, the rest by how many faults it has. The choice is the same for the same faults file, and it is complete: the other 2 are in the table as `not chosen`, and a second file can try them."), report);
  assert.ok(report.includes("| src/a.ts:3 | left 0 | not chosen |\n| src/a.ts:3 | left 1 | not chosen |"), report);
});

test("HEY-575: with nothing left out the last line is as it was, and no line speaks of a choice", () => {
  const report = reportOf({ tried: [tried({ kind: "caught" })], alreadyFailing: [], problems: [] }, 4 * GB, []);
  assert.equal(report, "break-check: 1 faults, 1 tried, 1 caught, 0 not caught, 0 not reached.");
});

const skipping = (names: string[], unnamed = 0) => ({ kind: "not-caught" as const, isSkipped: false, already: { names, unnamed } });
const linesOf = (...outcomes: Outcome[]): string[] => reportOf({ tried: outcomes.map(tried), alreadyFailing: [], problems: [] }, 4 * GB, []).split("\n");
const skippedLine = (...outcomes: Outcome[]): string | undefined => linesOf(...outcomes).find((line) => line.startsWith("Skipped with no fault"));

test("HEY-671: a row says how many tests were skipped with no fault, before the one skipped with it and the files with no verdict", () => {
  assert.equal(words(skipping(["a"])), "NOT CAUGHT (1 test was skipped, also with no fault)");
  assert.equal(words({ ...skipping(["a"], 1), isSkipped: true }), "NOT CAUGHT (2 tests were skipped, also with no fault) (a test was skipped with it)");
  const partial: Outcome = { kind: "partial", ran: 1, of: 2, isSkipped: false, unverdicted: 1, already: { names: ["a"], unnamed: 0 } };
  assert.equal(words(partial), "NOT CAUGHT by 1 of 2 test files (1 test was skipped, also with no fault) (1 of the test files this change adds or changes gave no verdict)");
});

test("HEY-671: one line above the table names the skipped tests once each and says what to do", () => {
  const partial: Outcome = { kind: "partial", ran: 1, of: 2, isSkipped: false, unverdicted: 0, already: { names: ["b.test.ts > only"], unnamed: 0 } };
  assert.equal(
    skippedLine(skipping(["a.test.ts > needs home"]), skipping(["a.test.ts > needs home"]), partial),
    "Skipped with no fault: a.test.ts > needs home; b.test.ts > only. A fault that only these would catch reads NOT CAUGHT. A run has a `HOME` of its own, and in the sandbox no network: give a path a test needs as `-- env NAME=/absolute/path <command>`, written out in full.",
  );
});

test("HEY-671: the line names ten tests and counts the rest, or only counts where the output names none", () => {
  const twelve = Array.from({ length: 12 }, (_, at) => `t${at}`);
  assert.ok(skippedLine(skipping(twelve, 2))?.startsWith("Skipped with no fault: t0; t1; t2; t3; t4; t5; t6; t7; t8; t9; and 4 more. "));
  assert.ok(skippedLine(skipping([], 2), skipping([], 2))?.startsWith("Skipped with no fault: 2 tests, which the test command's output does not name. "));
  assert.ok(skippedLine(skipping([], 1))?.startsWith("Skipped with no fault: 1 test, which"));
});

test("HEY-671: no line where nothing skipped is not caught, and one note where skipped tests cannot be counted", () => {
  assert.equal(skippedLine({ kind: "caught" }, skipping([])), undefined);
  const uncounted: Outcome = { kind: "not-caught", isSkipped: false, already: { names: [], unnamed: 0, isUncounted: true } };
  const note = "The test command's output is not one break-check can count skipped tests in: a fault may read NOT CAUGHT because its test was skipped. `--report <NAME>` compares test by test.";
  assert.equal(linesOf(uncounted, uncounted).filter((line) => line === note).length, 1);
  assert.ok(!linesOf(skipping([])).includes(note));
});
