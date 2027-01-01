import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { jsonOf } from "../../ticket-eval/fields.ts";
import { kept, NO_SANDBOX, stageHost, stageWorld } from "./stage.test.support.ts";
import { runStage } from "./stage.ts";
import type { Base } from "./stage.types.ts";

/** A binary file, a Latin-1 one, a deleted one and a changed mode. */
const CHANGE = String.raw`cd "$EVAL_TREE" && printf '\000\001\377' > blob.bin && printf 'caf\351\n' > latin.txt && rm old.txt && chmod +x run.sh`;

test("HEY-641: the patch applies to the starting commit and gives the builder's tree, binary, deleted and mode included", { skip: NO_SANDBOX }, async () => {
  const world = stageWorld();
  await runStage(world.request, stageHost(world, { fake: CHANGE }));
  const { sha } = jsonOf(kept(world, "base.json"), "base.json") as Base;
  fixtureGit(world.clone, "checkout", "--quiet", sha);
  fixtureGit(world.clone, "apply", "--binary", "--index", join(world.request.folder, "build-a.patch"));
  const changed = fixtureGit(world.clone, "diff", "--cached", "--raw", "--no-abbrev", sha).trim().split("\n").map((line) => line.split(/[ \t]/)).map(([, mode, , blob, status, path]) => [path, status, mode, blob]);
  assert.deepEqual(changed.map(([path, status, mode]) => [path, status, mode]), [["blob.bin", "A", "100644"], ["latin.txt", "A", "100644"], ["old.txt", "D", "000000"], ["run.sh", "M", "100755"]]);
  assert.equal(fixtureGit(world.clone, "cat-file", "-s", changed[0][3]).trim(), "3");
  assert.equal(fixtureGit(world.clone, "cat-file", "-s", changed[1][3]).trim(), "5", "the Latin-1 byte is one byte still");
});
