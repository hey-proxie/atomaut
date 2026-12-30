import assert from "node:assert/strict";
import { test } from "node:test";

import { intervalMs } from "./timers.ts";

test("an interval override is a whole number of ms above 0 in ATOMAUT_<name>, and anything else keeps the constant", () => {
  assert.equal(intervalMs({ ATOMAUT_TICK_MS: "1500" }, "TICK_MS", 30_000), 1500);
  for (const bad of [undefined, "", "0", "-5", "1.5", "soon"]) assert.equal(intervalMs({ ATOMAUT_TICK_MS: bad }, "TICK_MS", 30_000), 30_000, String(bad));
  assert.equal(intervalMs({ ATOMAUT_TRACKER_MS: "900" }, "TICK_MS", 30_000), 30_000, "each override names its own interval");
});
