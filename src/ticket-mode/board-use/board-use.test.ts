/** HEY-677: what the board measures of itself from the start of `ticket:serve` */
import assert from "node:assert/strict";
import { channel } from "node:diagnostics_channel";
import { test } from "node:test";
import { setImmediate, setTimeout } from "node:timers/promises";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

import { boardUse, startBoardUse } from "./board-use.ts";
import type { Collect, Repeated } from "./board-use.types.ts";

/** One full collection, made now. */
function collectNow(): void {
  setFlagsFromString("--expose-gc");
  (runInNewContext("gc") as Collect)();
}

test("nothing is measured until it starts; then programs and collections are, and the threads are read every five seconds", async () => {
  assert.equal(boardUse(), null);
  let listings = 0;
  const repeated: Repeated[] = [];
  startBoardUse({ pid: 1, list: async () => { listings += 1; return []; }, read: async () => "" }, (run, ms) => { repeated.push({ run, ms }); });
  channel("child_process").publish({ process: { spawnfile: "/usr/bin/gh", spawnargs: ["gh"] } });
  await setImmediate();
  assert.deepEqual([listings, repeated.map(({ ms }) => ms)], [1, [5000]]);
  await setImmediate();
  repeated[0]?.run();
  assert.equal(listings, 2);
  collectNow();
  await setTimeout(50);
  const use = boardUse();
  assert.deepEqual(use?.programs, { gh: 1 });
  assert.deepEqual(use?.threads, {});
  assert.ok((use?.gc.major ?? 0) > 0);
});
