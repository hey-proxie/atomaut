/**
 * The order path is `decide`, as in `pr-owner-routing.test.ts`: the withholding is its last step.
 * A queue ejection follows an approval, since REVIEW_REQUIRED would read as AWAITING_REVIEW before EJECTED in `stallReasonOf`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { STANDARD_MACHINERY_SIGNALS } from "../../org-health/fleet-build-readings.ts";
import { MACHINERY_SIGNALS } from "../../org-health/hold-and-rerun-readings.ts";

test("the signal is a standard machinery signal, named as the row names it", () => {
  assert.equal(MACHINERY_SIGNALS.OWNERLESS_PR_UNREACHED, "ownerless-pr-unreached");
  assert.ok(STANDARD_MACHINERY_SIGNALS.includes("ownerless-pr-unreached"));
});
