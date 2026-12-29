/** module: what keeps a hold, on a real repository (HEY-595). */
import assert from "node:assert/strict";
import { test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { BRANCH, commit, HELD, repositories, sent, unmerged, write } from "./repository-fixture.test.support.ts";

test("HEY-595: an uncommitted edit, an untracked file and an unpushed commit keep the hold", async () => {
  const { run } = repositories();
  assert.deepEqual(await unmerged(run), []);
  write(run, "session.ts", "edited\n");
  write(run, "new.ts", "new\n");
  const both = await unmerged(run);
  assert.deepEqual(both.toSorted((a, b) => a.localeCompare(b)), ["new.ts", "session.ts"]);
  fixtureGit(run, "checkout", "-q", "--", "session.ts");
  commit(run, "new.ts", "new\n");
  assert.deepEqual(await unmerged(run), ["new.ts"]);
});

test("HEY-595: a commit sent to a step branch and not merged keeps the hold, though HEAD left it", async () => {
  const { run } = repositories();
  sent(run, `${BRANCH}-step-2`);
  fixtureGit(run, "reset", "-q", "--hard", "origin/main");
  assert.deepEqual(await unmerged(run), HELD);
});

