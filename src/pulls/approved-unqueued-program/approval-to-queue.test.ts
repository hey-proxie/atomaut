/** Tests of `approval-to-queue.ts`. */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { ReviewRead } from "../approved-unqueued.types.ts";
import { approvalToQueueMinutes, approvedSince, p90Of, repositoryP90 } from "./approval-to-queue.ts";
import { ago, approvedAgo, merged, MIN, NOW, REPO } from "./approved-unqueued.test.support.ts";

test("the approval clock starts at the first approval after the last refusal, and a second approver does not restart it", () => {
  const at = (minutes: number, state: string): ReviewRead => ({ state, submittedAt: ago(minutes) });
  assert.equal(approvedSince([at(50, "APPROVED"), at(20, "APPROVED")]), NOW - 50 * MIN);
  assert.equal(approvedSince([at(50, "APPROVED"), at(40, "CHANGES_REQUESTED"), at(20, "APPROVED")]), NOW - 20 * MIN);
  assert.equal(approvedSince([at(50, "APPROVED"), at(40, "DISMISSED")]), null);
  assert.equal(approvedSince([at(50, "COMMENTED")]), null);
  assert.equal(approvedSince([{ state: "APPROVED", submitted_at: ago(30) }]), NOW - 30 * MIN);
});

test("the p90 is the nearest-rank value, always one that was measured", () => {
  assert.equal(p90Of([]), null);
  assert.equal(p90Of([7]), 7);
  assert.equal(p90Of([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), 9);
  assert.equal(p90Of([10, 1, 2, 3, 4, 5, 6, 7, 8, 9, 50]), 10);
});

test("approval-to-queue is measured from the approval to the first queue entry, and what cannot be measured is not a number", () => {
  assert.equal(approvalToQueueMinutes(merged(1, { approvedMin: 100, queuedMin: 93 })), 7);
  assert.equal(approvalToQueueMinutes(merged(2, { approvedMin: 100, queuedMin: null })), null);
  assert.equal(approvalToQueueMinutes(merged(3, { queuedMin: 90 })), null);
  assert.equal(approvalToQueueMinutes({ number: 4, mergedAt: ago(96), reviews: approvedAgo(90), queuedAt: [ago(95)] }), null);
  assert.equal(approvalToQueueMinutes({ number: 5, mergedAt: ago(101), reviews: approvedAgo(100), queuedAt: [ago(100)] }), 0);
});

test("the p90 is computed over approval-to-queue and compared against 5 minutes", () => {
  const within = Array.from({ length: 10 }, (_unused, at) => merged(at + 1, { approvedMin: 200 - at * 10, queuedMin: 200 - at * 10 - 3 }));
  const reading = repositoryP90(REPO, within);
  assert.deepEqual([reading.p90Minutes, reading.overTarget, reading.measured, reading.of], [3, false, 10, 10]);
  const slow = [...within.slice(0, 8), merged(98, { approvedMin: 300, queuedMin: 280 }), merged(99, { approvedMin: 300, queuedMin: 270 })];
  const over = repositoryP90(REPO, slow);
  assert.equal(over.p90Minutes, 20);
  assert.equal(over.overTarget, true);
  assert.equal(repositoryP90(REPO, [merged(1, { approvedMin: 20, queuedMin: 15 })]).overTarget, false);
  assert.equal(repositoryP90(REPO, []).overTarget, null);
});

test("only the newest 40 by merge time are in the p90, whatever order they were read in", () => {
  const old = Array.from({ length: 10 }, (_unused, at) => merged(100 + at, { approvedMin: 5000, queuedMin: 4000, mergedMin: 3999 }));
  const recent = Array.from({ length: 40 }, (_unused, at) => merged(at + 1, { approvedMin: 300 - at, queuedMin: 297 - at, mergedMin: 296 - at }));
  const reading = repositoryP90(REPO, [...old, ...recent]);
  assert.equal(reading.of, 40);
  assert.equal(reading.p90Minutes, 3);
});
