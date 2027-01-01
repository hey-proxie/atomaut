/**
 * `tickets.evalLive` turned off during a live `atomaut eval run`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { evaluate, liveHost, NO_SANDBOX, reasonsOf, runWorld, versionsOf, writeCase } from "./run.test.support.ts";

const skip = NO_SANDBOX;

test("turning tickets.evalLive off stops a run before its next trial", { skip }, async () => {
  const world = runWorld();
  writeCase(world, { isCalibrated: true, key: "ABC-1" });
  const answers = [true, true];
  const { results } = await evaluate(world, [...versionsOf(world), "--live", "--max-usd", "9"], liveHost(world, { isLiveOn: () => answers.pop() ?? false }));
  assert.deepEqual(reasonsOf(results), ["failed", "tickets.evalLive was turned off"]);
});
