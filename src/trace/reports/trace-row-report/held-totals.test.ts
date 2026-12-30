/** What the store holds in total. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { at, base } from "../../store/report-queries.test.support.ts";
import { heldTotalsOf } from "./held-totals.ts";

test("a deferral with no start time is held from when it was written", () => {
  const held = [base("deferral:no-start", "deferral", { at: at(5) })];
  assert.equal(heldTotalsOf(held).deferrals.earliest, at(5));
});
