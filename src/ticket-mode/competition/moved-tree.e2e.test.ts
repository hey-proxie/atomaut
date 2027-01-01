import assert from "node:assert/strict";
import { test } from "node:test";

import { hasKept, NO_SANDBOX, stageHost, stageWorld } from "./stage.test.support.ts";
import { runStage } from "./stage.ts";

test("HEY-641: a builder that puts a link where its tree was has no change read, so nothing outside its folder is", { skip: NO_SANDBOX }, async () => {
  const world = stageWorld();
  const said: string[] = [];
  const result = await runStage(world.request, stageHost(world, { fake: 'mv "$EVAL_TREE" "$EVAL_TREE.was" && ln -s /etc "$EVAL_TREE"', log: (line) => { said.push(line); } }));
  assert.match(result.reason, /^no candidate qualifies/);
  assert.equal(hasKept(world, "build-a.patch"), false);
  assert.ok(said.includes("a build's change could not be read: the tree is no longer the folder it was made as"), said.join("\n"));
});
