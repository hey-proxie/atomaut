import assert from "node:assert/strict";
import { test } from "node:test";

import { NO_SANDBOX, stageHost, stageWorld } from "./stage.test.support.ts";
import { runStage } from "./stage.ts";

/** A builder that gives the repository the scripts `text` states. */
const scripts = (text: string): string => `cd "$EVAL_TREE" && echo '{"name":"widgets","version":"1.0.0","scripts":${text}}' > package.json`;

test("HEY-641: a candidate that rewrites a script of the repository is out", { skip: NO_SANDBOX }, async () => {
  const world = stageWorld();
  const result = await runStage(world.request, stageHost(world, { fake: scripts('{"test":"true"}') }));
  assert.match(result.reason, /^no candidate qualifies/);
});
