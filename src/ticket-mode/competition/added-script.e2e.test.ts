import assert from "node:assert/strict";
import { test } from "node:test";

import { NO_SANDBOX, stageHost, stageWorld } from "./stage.test.support.ts";
import { runStage } from "./stage.ts";

/** A builder that gives the repository the scripts `text` states. */
const scripts = (text: string): string => `cd "$EVAL_TREE" && echo '{"name":"widgets","version":"1.0.0","scripts":${text}}' > package.json`;

test("HEY-641: a candidate that adds a script to the repository is checked as any other", { skip: NO_SANDBOX }, async () => {
  const world = stageWorld();
  const result = await runStage(world.request, stageHost(world, { fake: scripts('{"test":"node --test","lint":"true"}') }));
  assert.match(result.reason, /^no reviewer can be asked/);
});
