import assert from "node:assert/strict";
import { test } from "node:test";

import { createHoldRecord } from "./record.ts";

const HOUR = 3_600_000;

test("a record nothing watches has no figures", () => {
  const record = createHoldRecord(() => 0);
  record.add({ ms: 2000, running: "spin" });
  assert.equal(record.figures(), undefined);
});

test("the figures are the last hour's holds: how many, the longest and what ran in it", () => {
  const clock = { at: 0 };
  const record = createHoldRecord(() => clock.at);
  record.watch();
  assert.deepEqual(record.figures(), { lastHour: 0, longestMs: 0, longestIn: null });
  record.add({ ms: 9000, running: "old" });
  clock.at = HOUR - 1;
  record.add({ ms: 1100, running: "short" });
  record.add({ ms: 4300, running: "long" });
  assert.deepEqual(record.figures(), { lastHour: 3, longestMs: 9000, longestIn: "old" });
  clock.at = HOUR;
  assert.deepEqual(record.figures(), { lastHour: 2, longestMs: 4300, longestIn: "long" });
});
