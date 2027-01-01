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

test("HEY-660: the holds over 2 s are named by call and nearest frame, each by its longest, the ten longest only", () => {
  const clock = { at: 0 };
  const record = createHoldRecord(() => clock.at);
  record.add({ ms: 2000, running: "at-the-limit" });
  record.add({ ms: 3000, running: "execFile at a.ts:1 < b.ts:2" });
  record.add({ ms: 2500, running: "execFile at a.ts:1 < c.ts:3" });
  for (let n = 1; n <= 10; n += 1) record.add({ ms: 3000 + n, running: `call${n}` });
  const named = record.heldByCall();
  assert.equal(named.length, 10);
  assert.deepEqual([named[0], named.at(-1)], [{ heldBy: "call10", ms: 3010 }, { heldBy: "call1", ms: 3001 }]);
  record.add({ ms: 9000, running: "spin" });
  clock.at = HOUR - 1;
  assert.equal(record.heldByCall()[0].heldBy, "spin");
  clock.at = HOUR;
  assert.deepEqual(record.heldByCall(), []);
});

test("HEY-660: one call is named once, with its longest hold", () => {
  const record = createHoldRecord(() => 0);
  record.add({ ms: 3000, running: "execFile at a.ts:1 < b.ts:2" });
  record.add({ ms: 2500, running: "execFile at a.ts:1 < c.ts:3" });
  assert.deepEqual(record.heldByCall(), [{ heldBy: "execFile at a.ts:1", ms: 3000 }]);
});
