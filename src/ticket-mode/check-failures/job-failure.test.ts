/** module: HEY-435 -- a job with no failed test is named by the error it ended on, never by a test that passed */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { TEARDOWN_JOB_LOG } from "./fixture.ts";
import { failedTestsOf, jobFailureOf } from "./job-failure.ts";

const log = (...lines: string[]): string => lines.map((line) => `2026-12-26T12:00:00.000Z ${line}`).join("\n");

test("HEY-693: unittest's and pytest's headings name every failed test once, with its file", () => {
  const failed = log("ERROR: setUpClass (test_a.OpenClass)", "FAIL: test_x (pkg.test_b.Case.test_x) (i=1)", "FAILED tests/test_c.py::test_y[a b] - AssertionError: no", "FAILED tests/test_c.py::test_y[a b]", "FAILED (failures=2)", "ERROR: could not read the file (ENOENT: no such file)");
  assert.deepEqual(failedTestsOf(failed), [
    { name: "setUpClass (test_a.OpenClass)", isReport: false, file: "test_a.py" },
    { name: "test_x (pkg.test_b.Case.test_x)", isReport: false, file: "pkg/test_b.py" },
    { name: "tests/test_c.py::test_y[a b]", isReport: false, file: "tests/test_c.py" },
  ]);
  assert.deepEqual(failedTestsOf(log("✓ all", "##[error]boom")), []);
});

test("HEY-435: a job whose tests all passed is named by its global teardown's error, with the file it is about, and by no passed test", () => {
  const failure = present(jobFailureOf(TEARDOWN_JOB_LOG), "the failure named in the teardown job log");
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
    const failed = log(line, "Error during global teardown: Error: x");
    assert.deepEqual(jobFailureOf(failed), { kind: "test", text: name }, line);
  }
  for (const line of ["SandboxNotRemovedError at src/a.test.ts:41", "✖ 3 problems (3 errors, 0 warnings)", "✖ failing tests:", "not ok 2 - later # TODO", "✓ FAIL is a word here"]) {
    const passed = log(line);
    assert.equal(jobFailureOf(passed), null, line);
  }
});

test("HEY-435: the error a job ended on has its credentials hidden, and is cut to 500 characters", () => {
  const passwordLog = log("Error during global teardown: Error: password=hunter2hunter2", "x".repeat(600));
  const { text } = present(jobFailureOf(passwordLog), "the job failure of the password log");
  assert.match(text, /password=\[redacted: named-secret\]/);
  assert.equal(text.length, 500);
});

test("HEY-435: an earlier ##[error] is the line before the last one, and a runner's group line is not", () => {
  assert.deepEqual(jobFailureOf(log("##[error]src/b.ts(2,1): error TS2304", "##[error]Process completed with exit code 2.")), { kind: "error", text: "##[error]src/b.ts(2,1): error TS2304 ##[error]Process completed with exit code 2." });
  const { text } = present(jobFailureOf(log("##[error]src/a.ts(1,1): error TS2322", "##[error]src/b.ts(2,1): error TS2304", "##[endgroup]", "##[error]Process completed with exit code 2.")), "the job failure of the type-error log");
  assert.equal(text, "##[error]src/b.ts(2,1): error TS2304 ##[error]Process completed with exit code 2.");
});
