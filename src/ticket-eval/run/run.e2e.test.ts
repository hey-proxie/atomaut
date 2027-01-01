/**
 * `atomaut eval run` over a real repository, sandbox and processes: the two arms, their versions and the task code.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { evaluate, leftIn, NO_SANDBOX, runWorld, SOLVE_WHEN_BETTER, versionsOf, writeCase } from "./run.test.support.ts";

const skip = NO_SANDBOX;

test("each arm is briefed by its own checkout, works on identical task code, and the held-out test decides", { skip }, async () => {
  const world = runWorld();
  writeCase(world, { key: "ABC-1" });
  writeCase(world, { key: "ABC-2", isWithoutPreWork: true });
  const { code, results, printed } = await evaluate(world, [...versionsOf(world), "--fake", SOLVE_WHEN_BETTER]);
  assert.equal(code, 0);
  const rows = Object.fromEntries(results.trials.map((trial) => [`${trial.case} ${trial.arm}`, trial.outcome]));
  assert.deepEqual(rows, { "ABC-1 baseline": "failed", "ABC-1 candidate": "passed", "ABC-2 baseline": "missing-revision", "ABC-2 candidate": "missing-revision" });
  assert.equal(new Set(results.trials.flatMap((trial) => trial.taskCommit ?? [])).size, 1);
  assert.equal(results.mode, "simulated");
  assert.match(printed, /Simulated results/);
  assert.deepEqual(leftIn(world), []);
});

test("a revision that does not exist and one too old to be driven are each reported, and one revision for both arms is refused", { skip }, async () => {
  const world = runWorld();
  writeCase(world, { key: "ABC-1" });
  const { results } = await evaluate(world, ["--baseline", "no-such-ref", "--candidate", world.atomaut.old]);
  assert.equal(results.baseline.sha, null);
  assert.deepEqual(results.trials.map(({ arm, outcome }) => `${arm} ${outcome}`).toSorted((a, b) => a.localeCompare(b)), ["baseline missing-revision", "candidate not-started"]);
  assert.match(results.trials.find(({ arm }) => arm === "candidate")?.reason ?? "", /too old to be driven/);
  await assert.rejects(evaluate(world, ["--baseline", "main", "--candidate", world.atomaut.better]), /both arms are the same revision/);
});
