/**
 * #361: AN ARMED, GREEN, CONFLICTING PR SITS FOREVER, AND NOTHING SAYS WHY.
 *
 * `stalledVerdict` is the whole decision, as one pure function, and `mergeTreeConflict` drives the real
 * `git merge-tree --write-tree --name-only` invocation with an injectable runner so the parsing is tested
 * against real, captured output rather than a guessed shape. See queue-stalled.ts's own header for the
 * incident (#232/#281, 12.5 PR-hours invisible) and why `mergeable` is not the instrument.
 * The verdict reads through `newestConclusion`, which normalises gh's two spellings of a conclusion, so the predicates here must accept both.
 * The captured merge-tree output is never re-typed by hand, so the fixture cannot drift from what git emits.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { newestConclusion } from "../../ci/newest-check-run.ts";
import { DEFAULT_STALL_THRESHOLD_MS, mergeTreeConflict, stalledVerdict } from "./merge-conflict.ts";

test("#1100: BOTH of gh's spellings reach the same verdict, in this file's predicates too", () => {
  for (const [upper, lower] of [["SUCCESS", "success"], ["FAILURE", "failure"], ["CANCELLED", "cancelled"]]) {
    assert.deepEqual(
      stalledVerdict({ armed: true, gateConclusion: upper, conflict: false, ageMs: 9e8 }),
      stalledVerdict({ armed: true, gateConclusion: lower, conflict: false, ageMs: 9e8 }),
      `stalledVerdict must not care which API spelled \`${upper}\``);
  }

  const rollup = [{ name: "gate", conclusion: "SUCCESS", completedAt: "2026-09-12T12:00:00Z" }];
  const found = stalledVerdict({
    armed: true, gateConclusion: newestConclusion(rollup, "gate"), conflict: true, ageMs: 9e8,
  });
  assert.equal(found.stalled, true,
    "fed from `newestConclusion` -- THE PRODUCTION PATH -- a green armed conflicting PR must still be found; "
    + "this is the assertion the regression would have failed, and the suite had none like it");
  assert.equal(found.code, "CONFLICTING", "and reported under its own code, not a neighbouring one");
});

test("stalledVerdict: not armed at all is never this check's concern", () => {
  const verdict = stalledVerdict({ armed: false, gateConclusion: "SUCCESS", conflict: true, ageMs: 1e9 });
  assert.equal(verdict.stalled, false);
  assert.equal(verdict.code, "NOT_ARMED");
});

test("stalledVerdict: armed with gate still running (no conclusion) is healthy, not stalled", () => {
  const verdict = stalledVerdict({ armed: true, gateConclusion: null, conflict: false, ageMs: 10 });
  assert.equal(verdict.stalled, false);
  assert.equal(verdict.code, "WAITING");
});

test("stalledVerdict: armed, gate FAILURE (not SUCCESS) is WAITING too -- a different problem, not this one", () => {
  const verdict = stalledVerdict({ armed: true, gateConclusion: "FAILURE", conflict: false, ageMs: 1e9 });
  assert.equal(verdict.stalled, false);
  assert.equal(verdict.code, "WAITING");
});

test("stalledVerdict: armed, green, no conflict -- waiting its turn, never reported", () => {
  const verdict = stalledVerdict({ armed: true, gateConclusion: "SUCCESS", conflict: false, ageMs: 1e9 });
  assert.equal(verdict.stalled, false);
  assert.equal(verdict.code, "HEALTHY");
});

test("stalledVerdict: a conflict younger than the threshold is TOO_RECENT, not stalled -- avoids a false "
  + "alarm against a stale local view of origin/main", () => {
  const verdict = stalledVerdict({ armed: true, gateConclusion: "SUCCESS", conflict: true, ageMs: 60_000 });
  assert.equal(verdict.stalled, false);
  assert.equal(verdict.code, "TOO_RECENT");
});

test("stalledVerdict: MUTATION TARGET -- armed, green, conflict, past the threshold IS stalled", () => {
  const verdict = stalledVerdict({
    armed: true, gateConclusion: "SUCCESS", conflict: true, ageMs: DEFAULT_STALL_THRESHOLD_MS + 1,
  });
  assert.equal(verdict.stalled, true);
  assert.equal(verdict.code, "CONFLICTING");
});

test("stalledVerdict: exactly AT the threshold counts as past it -- the floor is inclusive of staleness, "
  + "never a reason to wait one more tick", () => {
  const verdict = stalledVerdict({
    armed: true, gateConclusion: "SUCCESS", conflict: true, ageMs: DEFAULT_STALL_THRESHOLD_MS,
  });
  assert.equal(verdict.stalled, true);
});

test("stalledVerdict: a custom thresholdMs is honoured, not the default silently", () => {
  const verdict = stalledVerdict({ armed: true, gateConclusion: "SUCCESS", conflict: true, ageMs: 5000, thresholdMs: 1000 });
  assert.equal(verdict.stalled, true);
});

test("mergeTreeConflict: a clean merge (exit 0, one tree-oid line) reports no conflict, no files", () => {
  const result = mergeTreeConflict("origin/main", "deadbeef",
    () => ({ status: 0, stdout: "dcbad582aeafecc9ed419818ab5cebf4c56247de\n" }));
  assert.deepEqual(result, { conflict: false, files: [] });
});

test("mergeTreeConflict: MUTATION TARGET -- real captured conflict output (PR #232's own shape) names "
  + "every conflicting file and none of the trailer noise", () => {
  const stdout = [
    "43bb45c033083196df4059b2d6b668f60c140698",
    "packages/agent-org/src/board/board-data.ts",
    "packages/agent-org/src/board/board-document.ts",
    "scripts/board-only-check.mjs",
    "packages/agent-org/src/board/board-report.ts",
    "scripts/ci-changed.ts",
    "packages/guards/src/isolation-gate.ts",
    "",
    "Auto-merging packages/agent-org/src/board/board-data.ts",
    "CONFLICT (content): Merge conflict in packages/agent-org/src/board/board-data.ts",
    "Auto-merging packages/agent-org/src/board/board-document.ts",
    "CONFLICT (content): Merge conflict in packages/agent-org/src/board/board-document.ts",
    "",
  ].join("\n");
  const result = mergeTreeConflict("origin/main", "deadbeef", () => ({ status: 1, stdout }));
  assert.equal(result.conflict, true);
  assert.deepEqual(result.files, [
    "packages/agent-org/src/board/board-data.ts", "packages/agent-org/src/board/board-document.ts", "scripts/board-only-check.mjs",
    "packages/agent-org/src/board/board-report.ts", "scripts/ci-changed.ts", "packages/guards/src/isolation-gate.ts",
  ]);
});

test("mergeTreeConflict: the tree-oid line itself is never reported as a conflicting FILE", () => {
  const stdout = "43bb45c033083196df4059b2d6b668f60c140698\nscripts/one.mjs\n\nAuto-merging scripts/one.mjs\n";
  const { files } = mergeTreeConflict("origin/main", "deadbeef", () => ({ status: 1, stdout }));
  assert.ok(!files.includes("43bb45c033083196df4059b2d6b668f60c140698"), "the tree oid must never be read as a path");
  assert.deepEqual(files, ["scripts/one.mjs"]);
});
