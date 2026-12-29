/** `neverScheduledVerdict` and `headCommittedAt`. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_NEVER_SCHEDULED_THRESHOLD_MS, headCommittedAt, neverScheduledVerdict } from "./never-scheduled.ts";

test("neverScheduledVerdict: ACCEPTANCE -- open, not draft, past the threshold, zero check runs -- flagged", () => {
  const verdict = neverScheduledVerdict({
    isDraft: false, ageMs: DEFAULT_NEVER_SCHEDULED_THRESHOLD_MS + 1, checkRunCount: 0,
  });
  assert.equal(verdict.stalled, true);
  assert.equal(verdict.code, "NEVER_SCHEDULED");
});

test("neverScheduledVerdict: exactly at the threshold counts as past it, same as every other floor in "
  + "this file", () => {
  const verdict = neverScheduledVerdict({ isDraft: false, ageMs: DEFAULT_NEVER_SCHEDULED_THRESHOLD_MS, checkRunCount: 0 });
  assert.equal(verdict.stalled, true);
});

test("neverScheduledVerdict: POSITIVE CONTROL -- a PR seconds old with no runs is TOO_RECENT, never "
  + "flagged -- ordinary Actions scheduling jitter is not this defect", () => {
  const verdict = neverScheduledVerdict({ isDraft: false, ageMs: 5000, checkRunCount: 0 });
  assert.equal(verdict.stalled, false);
  assert.equal(verdict.code, "TOO_RECENT");
});

test("neverScheduledVerdict: any check run at all -- whatever it concluded -- clears it, old or not", () => {
  for (const checkRunCount of [1, 3]) {
    assertCheckRunClears(checkRunCount);
  }
});

function assertCheckRunClears(checkRunCount: number) {
  const verdict = neverScheduledVerdict({
    isDraft: false, ageMs: DEFAULT_NEVER_SCHEDULED_THRESHOLD_MS * 10, checkRunCount,
  });
  assert.equal(verdict.stalled, false, `checkRunCount=${checkRunCount}`);
  assert.equal(verdict.code, "HAS_RUNS", `checkRunCount=${checkRunCount}`);
}

test("neverScheduledVerdict: a draft is never flagged, however old and however empty its check runs", () => {
  const verdict = neverScheduledVerdict({ isDraft: true, ageMs: DEFAULT_NEVER_SCHEDULED_THRESHOLD_MS * 100, checkRunCount: 0 });
  assert.equal(verdict.stalled, false);
  assert.equal(verdict.code, "DRAFT");
});

test("neverScheduledVerdict: a custom thresholdMs is honoured, not the default silently", () => {
  const verdict = neverScheduledVerdict({ isDraft: false, ageMs: 2000, checkRunCount: 0, thresholdMs: 1000 });
  assert.equal(verdict.stalled, true);
});

test("headCommittedAt: reads the committer date from a real, injected git log", () => {
  assert.equal(headCommittedAt("deadbeef", () => ({ status: 0, stdout: "2026-09-20T20:05:57+01:00\n" })),
    "2026-09-20T20:05:57+01:00");
});

test("headCommittedAt: a failed git (sha not fetched locally, or any other git failure) is `null`, never "
  + "coerced into an age of zero silently inside this function -- that choice belongs to the caller", () => {
  assert.equal(headCommittedAt("deadbeef", () => ({ status: 1, stdout: "" })), null);
  assert.equal(headCommittedAt("deadbeef", () => ({ status: 128 })), null);
});

test("headCommittedAt: empty stdout on a successful exit is also `null`, not an empty-string date", () => {
  assert.equal(headCommittedAt("deadbeef", () => ({ status: 0, stdout: "" })), null);
});
