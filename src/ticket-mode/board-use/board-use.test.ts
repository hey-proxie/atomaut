/** HEY-677: what the board measures of itself from the start of `ticket:serve` */
import assert from "node:assert/strict";
import { channel } from "node:diagnostics_channel";
import { mock, test } from "node:test";
import { setImmediate, setTimeout } from "node:timers/promises";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

import { boardUse, startBoardUse } from "./board-use.ts";
import type { Collect } from "./board-use.types.ts";

/** One full collection, made now. */
function collectNow(): void {
  setFlagsFromString("--expose-gc");
  (runInNewContext("gc") as Collect)();
}

test("nothing is measured until it starts; then programs and collections are, and the threads are read every five seconds", async () => {
  assert.equal(boardUse(), null);
  mock.timers.enable({ apis: ["setInterval"] });
  let listings = 0;
  startBoardUse({ pid: 1, list: async () => { listings += 1; return []; }, read: async () => "" });
  channel("child_process").publish({ process: { spawnfile: "/usr/bin/gh", spawnargs: ["gh"] } });
  await setImmediate();
  mock.timers.tick(4999);
  assert.equal(listings, 1);
  mock.timers.tick(1);
  assert.equal(listings, 2);
  mock.timers.reset();
  collectNow();
  await setTimeout(50);
  const use = boardUse();
  assert.deepEqual(use?.programs, { gh: 1 });
  assert.deepEqual(use?.threads, {});
  assert.ok((use?.gc.major ?? 0) > 0);
});
