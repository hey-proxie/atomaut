/** module: what is held again after a merge, and what cannot be read, on a real repository (HEY-595). */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { BRANCH, commit, git, HELD, merge, repositories, sent, unmerged } from "./repository-fixture.test.support.ts";
import { unmergedFiles } from "./unmerged.ts";

test("HEY-595: a branch changed after its squash merge holds the file again, and a deletion main never made holds it", async () => {
  const { run, other } = repositories();
  sent(run);
  merge(other, "--squash");
  fixtureGit(other, "push", "-q", "origin", "HEAD:main");
  commit(run, "session.ts", "four\n");
  assert.deepEqual(await unmerged(run), HELD);
  fixtureGit(run, "rm", "-q", "session.ts");
  fixtureGit(run, "commit", "-q", "-m", "gone");
  assert.deepEqual(await unmerged(run), HELD);
});

test("HEY-595: a folder that is no worktree cannot be read, and says so", async () => {
  const { run } = repositories();
  await assert.rejects(unmergedFiles(git, join(run, "..", ".."), BRANCH));
});
