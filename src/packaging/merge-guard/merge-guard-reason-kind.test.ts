// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every input is injected; the TESTS-FIRST reasons are asked about facts, and no lookup reaches GitHub.
/**
 * WHICH reason a refusal is, not just that there was one -- #455's split into
 * `packages/agent-org/src/merge-guard/reason-kind.ts`. Kept as ONE list rather than distributed per rule: "the guard
 * refused for ancestry and GitHub merged it" and "the guard refused for a missing check and GitHub merged
 * it" are different bugs, and #188's reconciliation log needs to tell them apart from a bare verdict.
 * PR-hold reasons have no kind: prHoldReasons refuses a push, and recordVerdict never logs it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { reasonKind } from "../../merge-guard/reason-kind.ts";
import { testsFirstEditReasons } from "../../pulls/merge-guard.ts";

const TEST_PATH = "src/packaging/merge-guard/merge-guard-reason-kind.test.ts";

test("reasonKind classifies every reason shape the rule modules actually produce", () => {
  const cases: [string, string][] = [
    ["BASE IS NOT main — it is `x`.", "BASE_NOT_MAIN"],
    ["NO CHECK RUNS EXIST for head abc — not one, ever.", "NO_RUNS"],
    ["REQUIRED CONTEXT NEVER RAN: changeset.", "MISSING_REQUIRED_CONTEXT"],
    ["STILL RUNNING: ts. Not a refusal forever — ask again.", "STILL_RUNNING"],
    ["FAILING: ts (failure).", "FAILING"],
    ["THIS HEAD DOES NOT CONTAIN main's TIP — it is 2 commit(s) behind.", "ANCESTRY"],
    ["EVERY RUN PREDATES THE CURRENT main. Newest run x, `main` tipped y.", "STALE"],
    ["WOULD CLOSE #237 \"example row\", but it is claimed.", "CLAIMED_BY_ANOTHER_SESSION"],
    ["GITHUB'S HEAD IS NOT THE BRANCH TIP: GitHub recorded abc, the branch's real tip is def.", "HEAD_MISMATCH"],
  ];
  for (const [reason, expected] of cases) assert.equal(reasonKind(reason), expected, reason);
});

test("a TESTS-FIRST reason that a PR moved its named tests is TESTS_FIRST_TESTS_MOVED, not UNCLASSIFIED", () => {
  const reasons = testsFirstEditReasons(7, { paths: [TEST_PATH], firstCommitFiles: [TEST_PATH], changedSinceFirst: [TEST_PATH], approvedBy: [] });
  assert.equal(reasons.length, 1);
  assert.equal(reasonKind(reasons[0]), "TESTS_FIRST_TESTS_MOVED", reasons[0]);
});

test("a TESTS-FIRST reason that the first commit lacks the named tests is TESTS_FIRST_NOT_IN_FIRST_COMMIT, not UNCLASSIFIED", () => {
  const reasons = testsFirstEditReasons(7, { paths: [TEST_PATH], firstCommitFiles: [], changedSinceFirst: [], approvedBy: [] });
  assert.equal(reasons.length, 1);
  assert.equal(reasonKind(reasons[0]), "TESTS_FIRST_NOT_IN_FIRST_COMMIT", reasons[0]);
});

test("an unrecognised reason is UNCLASSIFIED, never silently matched to the wrong kind", () => {
  assert.equal(reasonKind("something nobody wrote a pattern for"), "UNCLASSIFIED");
});

test("PR-HOLD REASONS (#266) DELIBERATELY HAVE NO KIND: they never enter the #188 reconciliation log", () => {
  assert.equal(reasonKind("#258 IS HELD by dispatcher, and you are worker-capture."), "UNCLASSIFIED");
});
