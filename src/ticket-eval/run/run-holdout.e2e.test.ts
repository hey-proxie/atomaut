/**
 * `atomaut eval run` on the holdout set: each use is logged with its hypothesis.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { evaluate, NO_SANDBOX, runWorld, versionsOf, writeCase } from "./run.test.support.ts";

const skip = NO_SANDBOX;

test("a run on a holdout case needs a hypothesis, which is logged, and the report says how often the set was used", { skip }, async () => {
  const world = runWorld();
  writeCase(world, { key: "ABC-3", split: "holdout" });
  const words = [...versionsOf(world), "--set", "holdout"];
  await assert.rejects(evaluate(world, words), /needs --hypothesis/);
  const { results, printed } = await evaluate(world, [...words, "--hypothesis", "the new brief passes more"]);
  assert.equal(results.holdoutUses, 1);
  assert.match(printed, /holdout set has been used 1 times/);
  assert.match(readFileSync(join(world.stateDir, "evals", "holdout-uses.jsonl"), "utf8"), /"hypothesis":"the new brief passes more","cases":\["ABC-3"\]/);
});
