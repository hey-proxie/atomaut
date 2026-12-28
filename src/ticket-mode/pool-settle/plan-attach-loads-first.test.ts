/** `plan-attach.ts` and `parked-plans.ts` import each other, so a value one of them reads from the other while it loads is not there yet when the other was loaded first. This file loads `plan-attach.ts` first and imports nothing else of the board. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { attachPlan } from "./plan-attach.ts";

test("plan-attach can be the first of its modules to load", () => {
  assert.equal(typeof attachPlan, "function");
});
