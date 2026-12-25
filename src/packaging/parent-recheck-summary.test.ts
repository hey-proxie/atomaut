import { test } from "node:test";
import assert from "node:assert/strict";
import { summarizeTestLog } from "../queue/parent-recheck-summary.ts";

/**
 * A realistic node:test TAP log shape: a failure near the top, buried among thousands of later passing subtests, then the real TAP summary at the end.
 */
function tapLogWithEarlyFailure(): string {
  const lines = ["TAP version 13", "# Subtest: some suite"];
  lines.push("not ok 7 - the summary states WHEN it was written, and that time is within 60 minutes of the render");
  lines.push("  ---");
  lines.push("  error: |-");
  lines.push("    expected 'stale' to equal 'fresh'");
  lines.push("  ...");
  for (let i = 8; i <= 4182; i++) lines.push(`ok ${i} - some passing subtest ${i}`);
  lines.push("# tests 4182");
  lines.push("# pass 4181");
  lines.push("# fail 1");
  return lines.join("\n");
}

test("#744 ACCEPTANCE: a failure near the TOP of a long log is still found and named -- the exact #718 shape", () => {
  const report = summarizeTestLog(tapLogWithEarlyFailure());
  assert.equal(report.verdict, "fail");
  assert.equal(report.failCount, 1);
  assert.equal(report.notOkLines.length, 1);
  assert.match(report.notOkLines[0], /not ok 7 - the summary states WHEN it was written/);
});

test("#744 MUTATION: reproducing the OLD tail -40 behaviour against the SAME log names no failure -- proves "
  + "the confirmed defect was real, not assumed", () => {
  const log = tapLogWithEarlyFailure();
  const last40 = log.split("\n").slice(-40);
  assert.ok(!last40.some((line) => /^not ok \d+/.test(line)),
    "the last 40 lines of this fixture must contain zero failing subtests, reproducing #718's real evidence gap");
  assert.ok(last40.every((line) => /^ok \d+|^#/.test(line)),
    "the last 40 lines must be entirely passing subtests and the TAP summary, the exact shape that read as "
    + "\"fail\" with no named cause");
});

test("a log with NO not-ok line and NO fail-count summary is unknown, never fail -- there is nothing to attribute", () => {
  const report = summarizeTestLog("some unrelated crash output\nnode:internal/process/promises\n");
  assert.equal(report.verdict, "unknown");
  assert.match(report.reason ?? "", /cannot be named|cannot determine/);
});

test("#744 ACCEPTANCE: a '# fail N' summary with N > 0 but no matching not-ok line is unknown -- the summary "
  + "and the detail disagree, so neither is trusted alone", () => {
  const report = summarizeTestLog("TAP version 13\nok 1 - something\n# tests 1\n# pass 0\n# fail 3\n");
  assert.equal(report.verdict, "unknown");
  assert.match(report.reason ?? "", /names no "not ok" line/);
});

test("'# fail 0' with no not-ok lines reads as unknown (there is nothing to name), never as a false fail", () => {
  const report = summarizeTestLog("TAP version 13\nok 1 - x\n# tests 1\n# pass 1\n# fail 0\n");
  assert.equal(report.verdict, "unknown");
});

test("CONTROL: a clean, real-shaped log with several genuine failures names every one, in order", () => {
  const log = "TAP version 13\nnot ok 3 - first failure\nok 4 - fine\nnot ok 5 - second failure\n"
    + "ok 6 - fine\n# tests 6\n# pass 4\n# fail 2\n";
  const report = summarizeTestLog(log);
  assert.equal(report.verdict, "fail");
  assert.equal(report.failCount, 2);
  assert.deepEqual(report.notOkLines, ["not ok 3 - first failure", "not ok 5 - second failure"]);
});
