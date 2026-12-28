/** HEY-525: what a lease that gave memory back is said to be able to hold */
import assert from "node:assert/strict";
import { test } from "node:test";
import { madeUpDesk } from "./desk.test.support.ts";

const GB = 1024 ** 3;

test("HEY-525: a lease that gave memory back is said to hold what fits by what it is allowed, not by what it has used so far", () => {
  const { desk, world } = madeUpDesk();
  const hold = { pid: 1, name: "tests", jobs: 2, memoryBytes: 0.4 * GB, allowedBytes: 16 * GB, at: 0 };
  desk.hold({ ...hold, givesBack: true });
  desk.sweep();
  world.now += 700_000;
  desk.sweep();
  // 2 held, and 2 more at the 8 GB a job is allowed; at the 0.2 GB booked for one it would be every free core.
  assert.equal(desk.small()[0]!.couldHold, 4);
});
