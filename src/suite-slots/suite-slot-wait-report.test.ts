/** HEY-552: the board says why a suite waits once, so each later report reads its reason again. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { sayingAgain } from "./suite-slot-wait-report.ts";
import type { WaitReport } from "./suite-slot-wait-report.types.ts";

/** A report that is always due, and what was said on it. */
function alwaysDue() {
  const said: string[] = [];
  const report: WaitReport = { record: () => {}, say: (reason) => { said.push(reason); }, isDue: () => true, waited: () => null, taken: () => {} };
  return { said, report };
}

test("what the board said is said at once, then what it says now, and the last words where that cannot be read, until the wait ends", async () => {
  const { said, report } = alwaysDue();
  const reads = ["second", null];
  const saying = sayingAgain(report, async () => reads.shift() ?? null, 5);
  await sleep(20);
  assert.deepEqual(said, [], "nothing before the board has said anything");
  saying.told("first");
  await sleep(40);
  saying.stop();
  const count = said.length;
  await sleep(20);
  assert.deepEqual([said.slice(0, 3), said.length], [["first", "second", "second"], count]);
});

test("a reason that is still being read when the wait ends is not said", async () => {
  const { said, report } = alwaysDue();
  const reading = Promise.withResolvers<string>();
  const saying = sayingAgain(report, async () => await reading.promise, 5);
  saying.told("first");
  await sleep(20);
  saying.stop();
  reading.resolve("late");
  await sleep(10);
  assert.deepEqual(said, ["first"]);
});
