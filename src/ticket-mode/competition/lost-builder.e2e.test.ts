import assert from "node:assert/strict";
import { test } from "node:test";

import { NO_SANDBOX, prints, stageHost, stageWorld } from "./stage.test.support.ts";
import { runStage } from "./stage.ts";

test("HEY-641: two builders lost to their provider leave the ticket to the ordinary run", { skip: NO_SANDBOX }, async () => {
  const world = stageWorld();
  const result = await runStage(world.request, stageHost(world, { claude: prints({ is_error: true, result: "API Error: 529 Overloaded" }) }));
  assert.deepEqual(result, { kind: "ordinary", reason: "both builders were lost to their provider" });
});
