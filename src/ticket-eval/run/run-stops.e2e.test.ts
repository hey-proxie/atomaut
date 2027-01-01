/**
 * What stops a trial of `atomaut eval run`: the switch turned off during a run, and a builder that runs past its time.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { evaluate, liveHost, NO_SANDBOX, reasonsOf, runWorld, versionsOf, writeCase } from "./run.test.support.ts";

const skip = NO_SANDBOX;

test("turning tickets.evalLive off stops a run before its next trial", { skip }, async () => {
  const world = runWorld();
  writeCase(world, { key: "ABC-1" });
  const answers = [true, true];
  const { results } = await evaluate(world, [...versionsOf(world), "--live", "--max-usd", "9"], liveHost(world, { isLiveOn: () => answers.pop() ?? false }));
  assert.deepEqual(reasonsOf(results), ["failed", "tickets.evalLive was turned off"]);
});

test("a builder that runs past the trial's time is a timeout, and a failed count", { skip }, async () => {
  const world = runWorld();
  writeCase(world, { key: "ABC-1", trialMinutes: 0.03 });
  const { results } = await evaluate(world, [...versionsOf(world), "--fake", "sleep 60"]);
  assert.deepEqual(results.trials.map(({ outcome }) => outcome), ["timeout", "timeout"]);
});
