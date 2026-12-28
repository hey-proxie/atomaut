/** HEY-525: what a lease that gave memory back is said to be able to hold */
import assert from "node:assert/strict";
import { test } from "node:test";

import { madeUpDesk } from "./desk.test.support.ts";
import { countShortage, MEMORY_KEPT_MS } from "./reservation.ts";

const GB = 1024 ** 3;

test("HEY-525: a lease that gave memory back is said to hold what fits by what it is allowed, not by what it has used so far", () => {
  const { desk, world } = madeUpDesk();
  const hold = { pid: 1, name: "tests", jobs: 2, memoryBytes: 0.4 * GB, allowedBytes: 16 * GB, at: 0 };
  desk.hold({ ...hold, givesBack: true });
  desk.sweep();
  world.now += 700_000;
  desk.sweep();
  assert.equal(desk.small()[0]!.couldHold, 4);
});

test("HEY-525: cores kept for an ask short of memory are given up after ten minutes of it, counted over the times it was seen short", () => {
  const patience = { from: 0, shortMs: 0 };
  countShortage(patience, 1000);
  countShortage(patience, 1000 + MEMORY_KEPT_MS - 1);
  assert.deepEqual(patience, { from: 0, shortMs: MEMORY_KEPT_MS - 1, shortAt: 1000 + MEMORY_KEPT_MS - 1 });
  countShortage(patience, 1000 + MEMORY_KEPT_MS);
  assert.deepEqual(patience, { from: 1000 + MEMORY_KEPT_MS, shortMs: 0, shortAt: undefined });
});
