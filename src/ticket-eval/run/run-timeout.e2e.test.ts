/**
 * A builder of `atomaut eval run` that runs past its time.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { evaluate, NO_SANDBOX, runWorld, versionsOf, writeCase } from "./run.test.support.ts";

const skip = NO_SANDBOX;

test("a builder that runs past the trial's time is a timeout, and a failed count", { skip }, async () => {
  const world = runWorld();
  writeCase(world, { key: "ABC-1", trialMinutes: 0.03 });
  const { results } = await evaluate(world, [...versionsOf(world), "--fake", "sleep 60"]);
  assert.deepEqual(results.trials.map(({ outcome }) => outcome), ["timeout", "timeout"]);
});
