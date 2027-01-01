import assert from "node:assert/strict";
import { test } from "node:test";

import { hasKept, kept, leftIn, NO_SANDBOX, stageHost, stageWorld } from "./stage.test.support.ts";
import { runStage } from "./stage.ts";

const skip = NO_SANDBOX;
/** What a builder was given, with its own folder's name taken out. */
const GIVEN = `cd "$EVAL_TREE" && { git rev-parse HEAD; sed 's#builds/[ab]/#builds/X/#g' "$EVAL_TICKET_DIR/brief.md"; } > seen.txt`;
const added = (patch: string) => patch.replaceAll(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "<time>").split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++"));

test("HEY-641: both builders get the same commit and the same brief, which names the plan step", { skip }, async () => {
  const world = stageWorld();
  const request = { ...world.request, step: 3 };
  await runStage(request, stageHost(world, { fake: GIVEN }));
  const [first, second] = ["a", "b"].map((candidate) => added(kept(world, `build-${candidate}.patch`)));
  assert.deepEqual(first, second);
  assert.match(first[0], /^\+[0-9a-f]{40}$/);
  assert.ok(first.some((line) => line.includes("Make sum add more.")));
  assert.ok(first.some((line) => line.includes("This build does step 3 of the plan, and only that step.")));
  assert.deepEqual(leftIn(world), [], "no work folder is left");
  assert.equal(hasKept(world, "live"), false);
});
