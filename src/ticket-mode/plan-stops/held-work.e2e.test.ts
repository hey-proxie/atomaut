/** HEY-499: what `heldWorkIn` reads of real worktrees. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { heldWorkIn } from "./held-work.ts";

const git = async (cwd: string, arguments_: readonly string[]): Promise<string> => fixtureGit(cwd, ...arguments_);

/** A repository in `folder` named `name`, with one commit that its `origin/main` holds. */
function repository(folder: string, name: string): string {
  const path = join(folder, name);
  fixtureGit(folder, "init", "--quiet", "--initial-branch=main", name);
  writeFileSync(join(path, "a.txt"), "a\n");
  fixtureGit(path, "add", "a.txt");
  fixtureGit(path, "commit", "--quiet", "-m", "one");
  fixtureGit(path, "update-ref", "refs/remotes/origin/main", "HEAD");
  return path;
}

test("HEY-499: a clean worktree holds nothing, one with a commit and an untracked file holds both, and one with no default branch cannot be ruled out", async () => {
  const folder = temporaryDirectory("held-work-");
  repository(folder, "clean");
  const changed = repository(folder, "changed");
  fixtureGit(changed, "commit", "--quiet", "--allow-empty", "-m", "two");
  mkdirSync(join(changed, "new"));
  writeFileSync(join(changed, "new", "a file.txt"), "n\n");
  fixtureGit(repository(folder, "orphan"), "update-ref", "-d", "refs/remotes/origin/main");
  assert.deepEqual(await heldWorkIn(git, folder, ["changed", "clean", "orphan"]), [
    { repository: "changed", holds: "holds 1 commit and 1 changed file: new/a file.txt" },
    { repository: "orphan", holds: "git cannot read it: it has none of origin/HEAD, origin/main, origin/master" },
  ]);
});
