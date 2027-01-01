import assert from "node:assert/strict";
import { test } from "node:test";

import { hasKept, kept, leftIn, NO_SANDBOX, stageHost, stageWorld } from "./stage.test.support.ts";
import type { Picked, Recorded } from "./stage.test.support.types.ts";
import { runStage } from "./stage.ts";

/** Both builders add a line to `sum.mjs`, and builder a one more. */
const BUILDS = 'echo "// by $EVAL_TREE" >> "$EVAL_TREE/sum.mjs"; case "$EVAL_TREE" in */builds/a/*) echo "// more" >> "$EVAL_TREE/sum.mjs" ;; esac';

test("HEY-641: the whole stage goes from two builds to a winner, by reviewers' scripts run in the sandbox", { skip: NO_SANDBOX }, async () => {
  const review = 'if grep -q "Review each one"; then echo \'{"findings":[]}\'; else echo "ANSWER: tie"; fi';
  const world = stageWorld();
  const result = await runStage(world.request, stageHost(world, { fake: BUILDS, review }));
  assert.deepEqual([result.kind, result.kind === "winner" && result.candidate, result.reason], ["winner", "b", "the reviewers call the candidates equal, and its change is smaller"]);
  const { programs } = JSON.parse(kept(world, "record.json")) as Recorded;
  assert.deepEqual(programs.filter(({ key }) => key.startsWith("review")).map(({ end }) => (end.answer as unknown as Picked).picked), ["tie", "tie"]);
  assert.deepEqual([hasKept(world, "review-1-1.json"), hasKept(world, "review-1-2-findings.json"), leftIn(world)], [true, true, []]);
});
