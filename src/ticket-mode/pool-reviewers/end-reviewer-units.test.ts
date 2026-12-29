/** HEY-559: which reviewer units a review's end names, from each place the pool keeps a reviewer's seat. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { reviewerUnits } from "./end-reviewer.ts";

const PR = "https://github.com/o/r/pull/11";

/** A pool that started a reviewer of the pull request at `old` and re-reviewed it at `new`, and keeps a seat for each, one in the look of `new`. */
const POOL = {
  reviewerStarted: new Set([`${PR}@old`, `${PR}0@other`]),
  reviewerRereviewed: new Set([`${PR}@new`]),
  reviewerMemory: { looks: new Map([[`${PR}@new`, { seat: "reviewer-3" }]]), heads: new Map([["reviewer-1", "old"], ["reviewer-2", "new"], ["reviewer-9", "other"]]) },
} as unknown as PoolContext;

function unitsAt(head?: string, seat?: string): string[] {
  const reviewer = Object.assign(createFakeReviewer(), seat !== undefined && { seatLabelOf: () => seat });
  return [...reviewerUnits(POOL, { reviewer, pr: PR, head })].toSorted(compareCodeUnits);
}

test("the units of one head are the seats started for it, the seat its look kept and the port's own", () => {
  assert.deepEqual(unitsAt("old"), ["agent-org-run-reviewer_1"]);
  assert.deepEqual(unitsAt("new"), ["agent-org-run-reviewer_2", "agent-org-run-reviewer_3"]);
  assert.deepEqual(unitsAt("old", "reviewer-4"), ["agent-org-run-reviewer_1", "agent-org-run-reviewer_4"]);
});

test("the units with no head named are those of every head remembered of this pull request, and no other's", () => {
  assert.deepEqual(unitsAt(), ["agent-org-run-reviewer_1", "agent-org-run-reviewer_2", "agent-org-run-reviewer_3"]);
});
