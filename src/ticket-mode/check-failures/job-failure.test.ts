// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure functions over strings written here
/** module: HEY-435 -- a job with no failed test is named by the error it ended on, never by a test that passed */
import assert from "node:assert/strict";
import { test } from "node:test";
import { TEARDOWN_JOB_LOG } from "./fixture.ts";
import { jobFailureOf } from "./job-failure.ts";

const log = (...lines: string[]): string => lines.map((line) => `2026-12-26T12:00:00.000Z ${line}`).join("\n");

test("HEY-435: a job whose tests all passed is named by its global teardown's error, with the file it is about, and by no passed test", () => {
  const failure = jobFailureOf(TEARDOWN_JOB_LOG)!;
  assert.equal(failure.kind, "error");
  assert.match(failure.text, /^Error during global teardown: Error: test-spawn-limit: .* src\/ticket-mode\/board-server\/serve-ticket-only-gate\.e2e\.test\.ts started 66 programs, and its limit is 50 /);
  assert.doesNotMatch(failure.text, /class-match|FAILS|judgeRun|##\[/);
});

test("HEY-435: with no teardown error, the job ended on its last ##[error] and the line before it, passing over what passed", () => {
  const said = jobFailureOf(log("##[error]an earlier one", "the lockfile is out of date", " ✓ src/failures/class-match.test.ts (31)", "ok 4 - fails softly", "| a FAILS row | 1s |", "    at run (x.ts:1:1)", "", "##[group]Cleanup", "##[error]Process completed with exit code 1.", "Post job cleanup."));
  assert.deepEqual(said, { kind: "error", text: "the lockfile is out of date ##[error]Process completed with exit code 1." });
  assert.deepEqual(jobFailureOf(log("✓ a FAILS b", "##[error]boom")), { kind: "error", text: "##[error]boom" });
});

test("HEY-435: only a line in the form of a failure names a failed test, and it comes before the error the job ended on", () => {
  for (const [line, name] of [["### [F01] src/a.test.ts :: adds", "src/a.test.ts :: adds"], [" FAIL  src/a.test.ts > adds", "src/a.test.ts > adds"], ["not ok 3 - adds", "adds"], ["  × adds (1.20s)", "adds"], ["✖ adds (3ms)", "adds"], ["✗ adds", "adds"]]) {
    assert.deepEqual(jobFailureOf(log(line, "Error during global teardown: Error: x")), { kind: "test", text: name }, line);
  }
  for (const line of ["SandboxNotRemovedError at src/a.test.ts:41", "✖ 3 problems (3 errors, 0 warnings)", "✖ failing tests:", "not ok 2 - later # TODO", "✓ FAIL is a word here"]) {
    assert.equal(jobFailureOf(log(line)), null, line);
  }
});

test("HEY-435: the error a job ended on has its credentials hidden, and is cut to 500 characters", () => {
  const { text } = jobFailureOf(log("Error during global teardown: Error: password=hunter2hunter2", "x".repeat(600)))!;
  assert.match(text, /password=\[redacted: secret\]/);
  assert.equal(text.length, 500);
});

test("HEY-435: an earlier ##[error] is the line before the last one, and a runner's group line is not", () => {
  const { text } = jobFailureOf(log("##[error]src/a.ts(1,1): error TS2322", "##[error]src/b.ts(2,1): error TS2304", "##[endgroup]", "##[error]Process completed with exit code 2."))!;
  assert.equal(text, "##[error]src/b.ts(2,1): error TS2304 ##[error]Process completed with exit code 2.");
});

test("HEY-435: a file's heading and a case's own name beside the FAIL line are one failed test", () => {
  assert.deepEqual(jobFailureOf(log(" ✗ src/b.test.ts (2)", "  ✗ group > adds (12ms)", " FAIL  src/b.test.ts > group > adds")), { kind: "test", text: "src/b.test.ts > group > adds" });
});
