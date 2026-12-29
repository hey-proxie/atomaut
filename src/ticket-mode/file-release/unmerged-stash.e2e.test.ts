/** module: stashed work keeps a hold, on a real repository (HEY-595). */
import assert from "node:assert/strict";
import { test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { repositories, unmerged, write } from "./repository-fixture.test.support.ts";

test("HEY-595: a change and a new file stashed on the ticket's branch keep their hold, another branch's stash does not", async () => {
  const { run } = repositories();
  write(run, "session.ts", "stashed\n");
  write(run, "new.ts", "new\n");
  fixtureGit(run, "stash", "push", "-q", "--include-untracked");
  const held = await unmerged(run);
  assert.deepEqual(held.toSorted((first, second) => first.localeCompare(second)), ["new.ts", "session.ts"]);
  fixtureGit(run, "checkout", "-q", "-b", "other/branch");
  fixtureGit(run, "stash", "drop", "-q");
  write(run, "session.ts", "theirs\n");
  fixtureGit(run, "stash", "push", "-q");
  assert.deepEqual(await unmerged(run), []);
});
