import assert from "node:assert/strict";
import { test } from "node:test";

import { NO_SANDBOX, stageHost, stageWorld } from "./stage.test.support.ts";
import { runStage } from "./stage.ts";

test("HEY-641: a candidate that fails the check is out, and two that do go to a person", { skip: NO_SANDBOX }, async () => {
  const world = stageWorld();
  const result = await runStage(world.request, stageHost(world, { fake: `echo 'export const sum = () => 0;' > "$EVAL_TREE/sum.mjs"` }));
  assert.equal(result.kind, "person");
  assert.match(result.reason, /^no candidate qualifies \(a: .*build-a\.patch, b: .*build-b\.patch\)$/);
});

/** A builder that gives the repository the scripts `text` states. */
const scripts = (text: string): string => `cd "$EVAL_TREE" && echo '{"name":"widgets","version":"1.0.0","scripts":${text}}' > package.json`;

test("HEY-641: a candidate that rewrites a script of the repository is out, and one that adds a script is not", { skip: NO_SANDBOX }, async () => {
  const world = stageWorld();
  const rewritten = await runStage(world.request, stageHost(world, { fake: scripts('{"test":"true"}') }));
  assert.match(rewritten.reason, /^no candidate qualifies/);
  const other = stageWorld();
  const added = await runStage(other.request, stageHost(other, { fake: scripts('{"test":"node --test","lint":"true"}') }));
  assert.match(added.reason, /^no reviewer can be asked/);
});
