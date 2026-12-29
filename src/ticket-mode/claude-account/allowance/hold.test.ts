import assert from "node:assert/strict";
import { test } from "node:test";

import { MIN, RESET, SAID, T0 } from "../allowance-fixture.ts";
import { holdAllowance, isHoldChanging } from "./hold.ts";

test("A11-434: a hold already on the same message and reset changes nothing, so a pass writes nothing for it", () => {
  const spent = { until: RESET, text: SAID };
  const held = holdAllowance({ max: 1, entries: [{ ticket: { key: "NBF-1" }, phase: "running", queuedAt: 0, waiting: true, prompt: "What do you want to do?" }] } as never, "NBF-1", { spent, now: T0 });
  const entry = held.entries[0];
  assert.equal(isHoldChanging(entry, spent), false);
  assert.equal(isHoldChanging(entry, { ...spent, until: RESET + 60 * MIN }), true, "a later reset is recorded");
  assert.equal(isHoldChanging({ ...entry, waiting: true }, spent), true, "a dialog marked since is cleared");
});
