/** HEY-642: the host's evaluator runs `eval run` for real, simulated, over two commits, and reads the results it wrote. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { NO_SANDBOX, runWorld, writeCase } from "../../ticket-eval/run/run.test.support.ts";
import { hostEvaluator } from "./evaluator.ts";

test("a simulated evaluation of two commits answers the results of its folder", { skip: NO_SANDBOX }, async () => {
  const world = runWorld();
  writeCase(world, { key: "H-1", split: "holdout" });
  const { plain, better, repository } = world.atomaut;
  let printed = "";
  const evaluator = hostEvaluator(world.host, (text) => { printed += text; });
  const folder = join(world.root, "proposal");
  const { results, isCancelled } = await evaluator.run({ repo: repository, base: plain, candidate: better, cases: ["H-1"], hypothesis: "better briefs", plan: world.plan, folder, maxUsd: null });
  assert.deepEqual([results.mode, results.cases, results.baseline.sha, results.candidate.sha, results.trials.length, isCancelled], ["simulated", ["H-1"], plain, better, 2, false]);
  assert.ok(printed.includes(folder));
});
