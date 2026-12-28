/**
 * A log that only records conflicts cannot tell "the two agreed" from "the two were never compared", so AGREED is recorded as explicitly as DISAGREED.
 * A verdict recorded after the PR resolved is not a disagreement, because main keeps moving and a merged head can read "behind" a tip it never needed to be tested against.
 * The write fails on a directory, not on permission bits, which differ across CI and a laptop.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import {
latestVerdictFor, realOutcomeFor, reconcile,
  recordVerdict, } from "../../merge-guard/reconciliation.ts";
import type { UseLogDirectory } from "./merge-guard-reconciliation.types.ts";

function withTemporaryLogDirectory(useLogDirectory: UseLogDirectory): void {
  const directory = mkdtempSync(join(tmpdir(), "merge-guard-log-"));
  try {
    useLogDirectory(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * Narrows `reconcile`'s discriminated union so a test can read `.record`'s fields.
 * @param result what `reconcile` returned
 */
function recordOf(result: ReturnType<typeof reconcile>) {
  assert.ok(result.record, `expected a record, got: ${result.reason}`);
  return result.record;
}

test("recordVerdict appends one entry with its reason KINDS, not just READY/REFUSED", () => {
  withTemporaryLogDirectory((directory) => {
    const log = join(directory, "log.jsonl");
    recordVerdict(log, 165, { code: 1, reasons: ["THIS HEAD DOES NOT CONTAIN main's TIP — it is 2 commit(s) behind.\n  more"] });
    const entry = latestVerdictFor(log, 165);
    assert.ok(entry);
    assert.equal(entry.prNumber, 165);
    assert.equal(entry.code, 1);
    assert.deepEqual(entry.reasonKinds, ["ANCESTRY"]);
  });
});

test("latestVerdictFor returns null for a PR nothing ever recorded, never an empty-but-present entry", () => {
  withTemporaryLogDirectory((directory) => {
    assert.equal(latestVerdictFor(join(directory, "does-not-exist.jsonl"), 165), null);
  });
});

test("latestVerdictFor picks the MOST RECENT entry when a PR was checked more than once", () => {
  withTemporaryLogDirectory((directory) => {
    const log = join(directory, "log.jsonl");
    recordVerdict(log, 165, { code: 1, reasons: ["THIS HEAD DOES NOT CONTAIN main's TIP — it is 2 commit(s) behind."] });
    recordVerdict(log, 165, { code: 0, reasons: [] });
    const entry = latestVerdictFor(log, 165);
    assert.ok(entry);
    assert.equal(entry.code, 0, "the branch was updated between the two checks; the later verdict wins");
  });
});

test("realOutcomeFor: MERGED is ACCEPTED, CLOSED is REFUSED, anything else is no outcome yet", () => {
  assert.equal(realOutcomeFor("MERGED"), "ACCEPTED");
  assert.equal(realOutcomeFor("CLOSED"), "REFUSED");
  assert.equal(realOutcomeFor("OPEN"), null, "no outcome exists yet -- never invent one");
});

const BEFORE_RESOLUTION = "2026-09-07T02:00:00.000Z";
const RESOLVED_AT = "2026-09-07T02:10:00.000Z";
const AFTER_RESOLUTION = "2026-09-07T02:20:00.000Z";

testEach("reconciliation of a READY verdict with its real outcome", [
  { name: "THE DISAGREEMENT CASE: guard said READY, the platform actually refused it", prNumber: 165, realOutcome: "REFUSED", agreement: "DISAGREED", codeMessage: "reconciling successfully is not the same as the two answers agreeing" },
  { name: "THE AGREEMENT CASE, stated explicitly — not merely the absence of a disagreement", prNumber: 100, realOutcome: "ACCEPTED", agreement: "AGREED" },
] as const, (testCase) => {
  const result = reconcile({
    prNumber: testCase.prNumber,
    recordedVerdict: { code: 0, reasonKinds: [], at: BEFORE_RESOLUTION },
    realOutcome: testCase.realOutcome,
    resolvedAt: RESOLVED_AT,
  });
  assert.equal(result.code, 0, testCase.codeMessage);
  const record = recordOf(result);
  assert.equal(record.guardVerdict, "READY");
  assert.equal(record.realOutcome, testCase.realOutcome);
  assert.equal(record.agreement, testCase.agreement);
});

test("a REFUSED verdict followed by a real refusal is ALSO an agreement", () => {
  const result = reconcile({
    prNumber: 101,
    recordedVerdict: { code: 1, reasonKinds: ["ANCESTRY"], at: BEFORE_RESOLUTION },
    realOutcome: "REFUSED",
    resolvedAt: RESOLVED_AT,
  });
  assert.equal(recordOf(result).agreement, "AGREED", "both said no; that is agreement too, not just a wash");
});

test("reconcile REFUSES rather than inventing an outcome for a PR that is still OPEN", () => {
  const result = reconcile({
    prNumber: 102, recordedVerdict: { code: 0, reasonKinds: [], at: BEFORE_RESOLUTION },
    realOutcome: null, resolvedAt: null,
  });
  assert.equal(result.code, 2, "INCONCLUSIVE, never a guess");
  assert.equal(result.record, null);
  assert.match(result.reason ?? "", /forward-only|no outcome/);
});

test("reconcile REFUSES when nothing was ever recorded for this PR", () => {
  const result = reconcile({
    prNumber: 103, recordedVerdict: null, realOutcome: "ACCEPTED", resolvedAt: RESOLVED_AT,
  });
  assert.equal(result.code, 2);
  assert.equal(result.record, null);
  assert.match(result.reason ?? "", /nothing to reconcile/);
});

test("reconcile REFUSES a verdict recorded AFTER the PR already resolved — a stale post-mortem question", () => {
  const result = reconcile({
    prNumber: 191,
    recordedVerdict: { code: 1, reasonKinds: ["ANCESTRY", "STALE"], at: AFTER_RESOLUTION },
    realOutcome: "ACCEPTED",
    resolvedAt: RESOLVED_AT,
  });
  assert.equal(result.code, 2, "INCONCLUSIVE, never recorded as a disagreement");
  assert.equal(result.record, null);
  assert.match(result.reason ?? "", /AFTER it resolved|stale post-mortem/);
});

test("MUTATION: a write failure is never a silent no-op", () => {
  withTemporaryLogDirectory((directory) => {
    assert.throws(() => recordVerdict(directory, 165, { code: 0, reasons: [] }),
      /could not write the log/,
      "a log that cannot write must say so loudly, not swallow the error and continue silently");
  });
});
