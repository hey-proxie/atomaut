import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { hasKept, leftIn, NO_SANDBOX, SETTINGS, stageHost, stageWorld } from "./stage.test.support.ts";
import { runStage } from "./stage.ts";

test("HEY-641: a starting tree that fails its own check starts no builder", { skip: NO_SANDBOX }, async () => {
  const world = stageWorld();
  const remote = join(world.clone, "..", "remote");
  writeFileSync(join(remote, "sum.mjs"), "export const sum = () => 0;\n");
  fixtureGit(remote, "commit", "--quiet", "--all", "--message", "broken");
  const said: string[] = [];
  const result = await runStage(world.request, stageHost(world, { fake: "true", log: (line) => { said.push(line); } }));
  assert.deepEqual(result, { kind: "ordinary", reason: "the starting tree fails its own check" });
  assert.deepEqual(said, ["the starting tree fails its own check in the sandbox"]);
  assert.equal(hasKept(world, "build-a.json"), false);
  assert.deepEqual(leftIn(world), []);
});

test("HEY-641: with the strategy absent or off, nothing is started or written", async () => {
  const world = stageWorld();
  for (const settings of [undefined, { ...SETTINGS, enabled: false }]) {
    assert.deepEqual(await runStage(world.request, stageHost(world, { settings: () => settings })), { kind: "ordinary", reason: "the competitive strategy is off" });
  }
  assert.equal(hasKept(world, "."), false);
  assert.deepEqual(leftIn(world), []);
});
