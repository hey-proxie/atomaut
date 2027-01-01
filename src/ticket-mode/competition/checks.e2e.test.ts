import assert from "node:assert/strict";
import { test } from "node:test";

import { NO_SANDBOX, stageHost, stageWorld } from "./stage.test.support.ts";
import { runStage } from "./stage.ts";

test("HEY-641: a candidate that fails the check is out, and two that do go to a person", { skip: NO_SANDBOX }, async () => {
  const world = stageWorld();
  const result = await runStage(world.request, stageHost(world, { fake: `echo 'export const sum = () => 0;' > "$EVAL_TREE/sum.mjs"` }));
  assert.equal(result.kind, "person");
  assert.match(result.reason, /^no candidate qualifies \(a: .*build-a\.patch, b: .*build-b\.patch\)$/);
});
