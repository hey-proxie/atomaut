/**
 * A run that is cancelled leaves no process and no folder.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { assertNothingLeft, startedRun } from "./cleanup.test.support.ts";
import { NO_SANDBOX, runWorld } from "./run.test.support.ts";

const skip = NO_SANDBOX;

test("a cancelled run ends its processes, removes its folders and exits 130", { skip }, async () => {
  const world = runWorld();
  const started = await startedRun(world);
  started.child.kill("SIGINT");
  assert.equal(await started.exited, 130);
  await assertNothingLeft(world, started);
});
