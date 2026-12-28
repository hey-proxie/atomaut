/**
 * agent-org#1268: THE REVIEWER'S ORDER NAMES THE `row-review` SKILL ONLY BEHIND `review.rowReviewSkill`.
 * Flag off, the order is the old sentence with the contradiction (it asked for one comment where the role file says to post none) removed; flag on, it names the skill and sends
 * the verdict to the role file's way of posting. The flag is read where orders are decided, so the reading that matters is `decide`'s, not `perPullRequestOrders`' alone.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { FLAG_REGISTRY } from "../../flags/machinery-flag.ts";
import { ROW_REVIEW_SKILL_FLAG } from "../../work-gate/pr-orders/pr-gate-readings/order-switches.ts";

test("the flag is `review.rowReviewSkill`, a flag `machinery:flag` can switch", () => {
  assert.equal(ROW_REVIEW_SKILL_FLAG, "review.rowReviewSkill");
  assert.ok(FLAG_REGISTRY.includes(ROW_REVIEW_SKILL_FLAG));
});
