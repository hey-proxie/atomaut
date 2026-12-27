/**
 * Five rows shelved for 30 minutes is a ledger incident, which is why the gate's thresholds are those.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { MINUTE, T0 } from "./blocking-impact/blocking-impact-fixture.ts";
import { topBlocker } from "./blocking-impact.ts";

test("the top blocker counts only the last 24 hours", () => {
  const old = { at: T0 - 25 * 60 * MINUTE, holder: "worker-b", row: 200, rows: 20, minutes: 500 };
  const recent = { at: T0 - MINUTE, holder: "worker-a", row: 100, rows: 5, minutes: 2 };
  assert.equal(topBlocker({ at: T0, episodes: {}, samples: [old, recent] }, T0)?.holder, "worker-a");
});
