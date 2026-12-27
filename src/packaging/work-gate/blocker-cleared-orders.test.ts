/** The blocker-cleared order: which rows it asks about, the back-off of its repeat asks, and the claimed and clearing cases. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "../../plugins/active.ts";
import { JUDGMENT_CAUSES } from "../../failures/cause-declaration.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

test("#2741: blocker-cleared is JUDGMENT, the same reclassification row-branch-unshipped got for the same reason", () => {
  assert.ok(JUDGMENT_CAUSES.includes("blocker-cleared"),
    "a clearing a holder has already answered does not become false again twenty minutes later -- an "
    + "ACTION cause's WAKE_TTL_MS re-ask hit MAX_DELIVERIES inside its own first PROMOTION_ASK_WINDOW_MS "
    + "and escalated #1756 twice in one day before the row's own backoff window ever went quiet");
});
