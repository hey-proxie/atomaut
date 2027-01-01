import assert from "node:assert/strict";
import { test } from "node:test";

import { hasKept, leftIn, NO_SANDBOX, stageHost, stageWorld } from "./stage.test.support.ts";
import { runStage } from "./stage.ts";

test("HEY-641: the ticket removed while a reviewer runs ends it, and no process or folder is left", { skip: NO_SANDBOX, timeout: 60_000 }, async () => {
  const world = stageWorld();
  const removal = new AbortController();
  const watch = setInterval(() => {
    if (hasKept(world, "record.json") && hasKept(world, "build-b.patch") && hasKept(world, "build-a.patch")) removal.abort();
  }, 20);
  const result = await runStage(world.request, stageHost(world, { fake: 'echo "// by $EVAL_TREE" >> "$EVAL_TREE/sum.mjs"', review: "sleep 120", cancelled: removal.signal }));
  clearInterval(watch);
  assert.deepEqual([result.kind, leftIn(world)], ["cancelled", []]);
});
