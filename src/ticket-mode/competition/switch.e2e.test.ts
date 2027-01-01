import assert from "node:assert/strict";
import { test } from "node:test";

import { hasKept, kept, NO_SANDBOX, SETTINGS, stageHost, stageWorld } from "./stage.test.support.ts";
import { runStage } from "./stage.ts";

test("HEY-641: the switch is read before each program, so one turned off between two polls starts no builder", { skip: NO_SANDBOX }, async () => {
  const world = stageWorld();
  let isOff = false;
  const settings = () => {
    isOff ||= hasKept(world, "record.json") && kept(world, "record.json").includes('"key"');
    return { ...SETTINGS, enabled: !isOff };
  };
  const result = await runStage(world.request, { ...stageHost(world, { fake: 'echo more >> "$EVAL_TREE/sum.mjs"', settings }), pollMs: 600_000 });
  assert.deepEqual(result, { kind: "ordinary", reason: "the competitive strategy is off" });
  assert.equal(hasKept(world, "build-a.patch"), false);
});
