/**
 * A run that is killed leaves its processes and folders, which the next `atomaut eval` command removes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { runNode } from "../../lib/stand-ins/canary-run-fixture.ts";
import { assertNothingLeft, ROOT, startedRun } from "./cleanup.test.support.ts";
import { leftIn, NO_SANDBOX, runWorld } from "./run.test.support.ts";

const skip = NO_SANDBOX;

test("what a killed run left is removed by the next atomaut eval command", { skip }, async () => {
  const world = runWorld();
  const started = await startedRun(world);
  started.child.kill("SIGKILL");
  await started.exited;
  assert.notDeepEqual(leftIn(world), []);
  const next = runNode({ dir: world.root, env: started.environment }, ROOT, ["src/bin.ts", "eval", "demo"]);
  assert.match(next.output, /eval: removed what the crashed run run-\d+-\d+ left/);
  await assertNothingLeft(world, started);
});
