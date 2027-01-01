/**
 * The token cap of a live `atomaut eval run`, with a script standing for `claude`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { evaluate, liveHost, NO_SANDBOX, reasonsOf, runWorld, versionsOf, writeCase } from "./run.test.support.ts";

const skip = NO_SANDBOX;

test("a live run stops new starts at the token cap", { skip }, async () => {
  const world = runWorld();
  writeCase(world, { isCalibrated: true, key: "ABC-1" });
  const { results } = await evaluate(world, [...versionsOf(world), "--live", "--max-usd", "9"], liveHost(world, { tokenCap: 100 }));
  assert.deepEqual(reasonsOf(results), ["failed", "the token cap of 100 was reached (tickets.evalTokenCap)"]);
});
