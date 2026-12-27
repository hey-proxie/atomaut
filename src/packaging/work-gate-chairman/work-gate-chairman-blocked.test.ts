/** A delivery at the first emission is held for the TTL, which outlasts the key's last emission. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { PROMOTION_ASK_WINDOW_MS } from "../../work-gate/vocabulary.ts";
import { JUDGMENT_TTL_MS } from "../../wake/seat-reset.ts";

test("the window is exactly the judgment TTL, so one delivery per window and no state (the coupling is the mechanism)", () => {
  assert.equal(PROMOTION_ASK_WINDOW_MS, JUDGMENT_TTL_MS,
    "`wake` dedupes a judgment cause for JUDGMENT_TTL_MS; a shorter window asks twice, a longer one is the treadmill");
});
