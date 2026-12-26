// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure functions over strings written here
import assert from "node:assert/strict";
import { test } from "node:test";
import { TEARDOWN_JOB_LOG } from "./fixture.ts";
import { jobFailureOf } from "./job-failure.ts";
import { logExcerpt } from "./log-excerpt.ts";

/** The escape character that colours a log line. */
const ESCAPE = "\u{1B}";
const stamped = (...lines: string[]): string => lines.map((line) => `2026-12-24T11:05:16.249Z ${line}`).join("\n");
const excerpt = (log: string, chars = 2000): string => logExcerpt(log, { chars, patterns: [] });

test("a full report's headings give the test names, each with its error message's first and last lines, and the VERDICT line", () => {
  const message = Array.from({ length: 20 }, (_, at) => `reason ${at}`).join("\n");
  const said = excerpt(stamped("## Failures", "### [F01] src/a.test.ts :: adds up", "details:", "```json", `      "message": ${JSON.stringify(message)},`, "```",
    "### [F02] src/b.test.ts :: holds", `      "message": "boom",`, "VERDICT fail: 2 of 9 tests failed in 2 files", "##[error]Process completed with exit code 1."));
  assert.match(said, /^failing tests \(2\):\n- src\/a\.test\.ts :: adds up\n- src\/b\.test\.ts :: holds\n/);
  assert.match(said, /reason 0\n/);
  assert.match(said, /reason 19/);
  assert.doesNotMatch(said, /reason 10\n/);
  assert.match(said, /VERDICT fail: 2 of 9 tests failed in 2 files/);
  assert.doesNotMatch(said, /exit code 1|2026-12-24T/);
});

test("rstest's FAIL lines give the file and test, with the lines that follow as the message", () => {
  const said = excerpt(stamped(`${ESCAPE}[31m FAIL ${ESCAPE}[0m src/c.test.ts > outer > inner`, "AssertionError: expected 1 to be 2", "    at src/c.test.ts:4:1", "the last reason", " FAIL  src/d.test.ts > other", "Error: nope"));
  assert.match(said, /- src\/c\.test\.ts > outer > inner\n- src\/d\.test\.ts > other\n/);
  assert.match(said, /AssertionError: expected 1 to be 2\n {2}the last reason/);
  assert.doesNotMatch(said, /\bat src|\u{1b}/u);
});

test("a run whose tests all passed, red for what a test file left behind, names that file before anything else", () => {
  const said = excerpt(stamped("private-tmp: 1 test file(s) left something in their private TMPDIR (removed with the run):", "  src/a.test.ts left 1 in its TMPDIR: made-aLgV23; made-aLgV23: directory of 1 entry",
    "Error during global teardown: Error: private-tmp: 1 test file(s) left something in their private TMPDIR", "    at finishRun (src/test-host/private-temporary.ts:116:51)", "##[error]Process completed with exit code 1."));
  assert.match(said, /^private-tmp: 1 test file\(s\) left something.*\n {2}src\/a\.test\.ts left 1 in its TMPDIR: made-aLgV23/);
});

test("a run with failing tests names those first, and the test file that left something behind after them", () => {
  const said = excerpt(stamped("private-tmp: 1 test file(s) left something in their private TMPDIR (removed with the run):", "  src/a.test.ts left 1 in its TMPDIR: made-aLgV23; made-aLgV23: directory of 1 entry",
    "### [F01] src/b.test.ts > the one that fails", '  "message": "expected 1 to be 2",', "##[error]Process completed with exit code 1."));
  assert.match(said, /^failing tests \(1\):\n- src\/b\.test\.ts > the one that fails\n(.*\n)*.*expected 1 to be 2\n(.*\n)*private-tmp: 1 test file\(s\) left something/);
});

test("any other log gives its ::error lines and the last lines before the step failed, and none after", () => {
  const said = excerpt(stamped(...Array.from({ length: 60 }, (_, at) => `line ${at}`), "::error file=a.ts::bad thing", "##[error]Process completed with exit code 2.", "Post job cleanup."));
  assert.match(said, /::error file=a\.ts::bad thing/);
  assert.match(said, /last lines before the step failed:\n(.*\n)*line 59/);
  assert.doesNotMatch(said, /line 10\n|Post job cleanup/);
});

test("an excerpt over the size keeps its start and its end, and says it was cut", () => {
  const said = excerpt(stamped(...Array.from({ length: 25 }, (_, at) => `line ${at} ${"x".repeat(200)}`), "the reason printed last"), 500);
  assert.ok(said.length <= 500, String(said.length));
  assert.match(said, /^last lines before the step failed:/);
  assert.match(said, /characters cut/);
  assert.match(said, /the reason printed last$/);
});

test("anything that looks like a token is hidden, before a line is cut", () => {
  const secrets = [`ghs_${"a1".repeat(20)}`, `github_pat_${"b2".repeat(30)}`, `sk-ant-${"c3".repeat(20)}`, "eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl", "Bearer abcdefgh12345678", "password=hunter2hunter2", "https://user:pa55word@example.invalid/x", "AKIAABCDEFGHIJKLMNOP"];
  const said = excerpt(stamped(...secrets.map((secret) => `saw ${secret}`), `${"y".repeat(280)} ghp_${"d4".repeat(20)}`));
  for (const secret of ["a1a1a1", "b2b2b2", "c3c3c3", "c2lnbmF0dXJl", "abcdefgh12345678", "hunter2", "pa55word", "AKIAABCDEFGHIJKLMNOP", "d4d4"]) assert.ok(!said.includes(secret), secret);
  assert.match(said, /\[redacted: /);
});

test("HEY-435: a log with no failed test gives the error the job ended on once, the lane's same one, without passed tests or table rows", () => {
  const said = excerpt(TEARDOWN_JOB_LOG, 12_000);
  assert.match(said, /^the job ended on:\nError during global teardown: .*\n {2}src\/ticket-mode\/board-server\/serve-ticket-only-gate\.e2e\.test\.ts started 66 programs, and its limit is 50 /);
  assert.ok(said.replaceAll(/\n\s*/g, " ").startsWith(`the job ended on: ${jobFailureOf(TEARDOWN_JOB_LOG)!.text}`));
  assert.equal(said.split("started 66 programs").length, 2);
  assert.doesNotMatch(said, /class-match|✓|^\|/m);
  assert.match(said, /last lines before the step failed:\n(.*\n)*.*Test Files/);
});

test("HEY-435: an ##[error] the job ended on is printed once", () => {
  const said = excerpt(stamped("the lockfile is out of date", "##[error]no such version"));
  assert.equal(said, "the job ended on:\nthe lockfile is out of date\n##[error]no such version");
});

test("HEY-435: a TAP failure names its test, and its message stops at the next passed test", () => {
  const said = excerpt(stamped("not ok 1 - adds", "  expected 2", "ok 2 - a test that FAILS softly"));
  assert.equal(said, "failing tests (1):\n- adds\nadds:\n    expected 2");
});

test("HEY-435: one rstest failure printed three ways is listed once", () => {
  const said = excerpt(stamped(" ✗ src/b.test.ts (2)", "  ✗ group > adds (12ms)", " FAIL  src/b.test.ts > group > adds", "AssertionError: x"));
  assert.match(said, /^failing tests \(1\):\n- src\/b\.test\.ts > group > adds\n/);
});

test("a failure's message keeps table rows and ticks of its own", () => {
  const block = excerpt(stamped(" FAIL  src/a.test.ts > t", "- Expected", "| name | value |", "✓ done"));
  assert.match(block, /\| name \| value \|\n {2}✓ done/);
  assert.match(excerpt(stamped("not ok 1 - adds", "  expected: |-", "    ✓ done")), /expected: \|-\n +✓ done/);
});

test("an ##[error] of the exit code alone is not called what the job ended on", () => {
  assert.doesNotMatch(excerpt(stamped("##[group]Run x", "##[error]Process completed with exit code 1.")), /the job ended on/);
});
