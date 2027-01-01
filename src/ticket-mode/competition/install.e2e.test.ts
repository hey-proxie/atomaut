import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { NO_SANDBOX, stageHost, stageWorld } from "./stage.test.support.ts";
import { runStage } from "./stage.ts";

test("HEY-641: a starting tree whose dependencies do not install starts no builder", { skip: NO_SANDBOX }, async () => {
  const world = stageWorld();
  const remote = join(world.clone, "..", "remote");
  writeFileSync(join(remote, "package.json"), JSON.stringify({ name: "widgets", version: "1.0.0", scripts: { test: "true" }, dependencies: { absent: "1.0.0" } }));
  fixtureGit(remote, "commit", "--quiet", "--all", "--message", "a lockfile left behind");
  const said: string[] = [];
  const result = await runStage(world.request, stageHost(world, { log: (line) => { said.push(line); } }));
  assert.equal(result.kind, "ordinary");
  assert.match(said[0], /^no starting tree: /);
});
