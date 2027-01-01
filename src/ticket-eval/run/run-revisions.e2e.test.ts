/**
 * `atomaut eval run` on a revision that does not exist, one too old to be driven and one given for both arms.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { evaluate, NO_SANDBOX, runWorld, writeCase } from "./run.test.support.ts";

const skip = NO_SANDBOX;

test("a revision that does not exist and one too old to be driven are each reported, and one revision for both arms is refused", { skip }, async () => {
  const world = runWorld();
  writeCase(world, { key: "ABC-1" });
  const { results } = await evaluate(world, ["--baseline", "no-such-ref", "--candidate", world.atomaut.old]);
  assert.equal(results.baseline.sha, null);
  assert.deepEqual(results.trials.map(({ arm, outcome }) => `${arm} ${outcome}`).toSorted((a, b) => a.localeCompare(b)), ["baseline missing-revision", "candidate not-started"]);
  assert.match(results.trials.find(({ arm }) => arm === "candidate")?.reason ?? "", /too old to be driven/);
  await assert.rejects(evaluate(world, ["--baseline", "main", "--candidate", world.atomaut.better]), /both arms are the same revision/);
});
