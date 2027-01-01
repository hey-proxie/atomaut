import assert from "node:assert/strict";
import { test } from "node:test";

import { NO_SANDBOX, stageHost, stageWorld } from "./stage.test.support.ts";
import { runStage } from "./stage.ts";

test("HEY-641: with every reviewer lost a person decides, and is named both patches", { skip: NO_SANDBOX }, async () => {
  const world = stageWorld();
  const result = await runStage(world.request, stageHost(world, { fake: 'echo "// by $EVAL_TREE" >> "$EVAL_TREE/sum.mjs"' }));
  assert.equal(result.kind, "person");
  assert.match(result.reason, /^no reviewer can be asked \(a: .*build-a\.patch, b: .*build-b\.patch\)$/);
});
