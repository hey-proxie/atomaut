/** module: what counts as merged, on a real repository (HEY-595). */
import assert from "node:assert/strict";
import { test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { commit, merge, repositories, sent, unmerged } from "./repository-fixture.test.support.ts";

const MERGES = [["a merge commit", "--no-ff", false], ["a squash merge main changed after", "--squash", true]] as const;

for (const [name, how, isChangedAfter] of MERGES) {
  test(`HEY-595: ${name} counts as merged`, async () => {
    const { run, other } = repositories();
    sent(run);
    merge(other, how);
    if (isChangedAfter) commit(other, "session.ts", "three\n");
    fixtureGit(other, "push", "-q", "origin", "HEAD:main");
    assert.deepEqual(await unmerged(run), []);
  });
}

