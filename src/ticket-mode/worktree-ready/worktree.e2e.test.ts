// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- real git, in repositories this file builds in its own temporary directories; nothing reaches a network remote
/**
 * A ticket's worktree with real git and the real `git` seam: made, then reattached after its folder was deleted. `worktree.test.ts` holds every case.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { addWorktree, defaultGit, excludeFromGit, worktreePath } from "./worktree.ts";

const scratch = realpathSync(temporaryDirectoryForFile("ticket-worktree-e2e-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const run = (cwd: string, ...arguments_: string[]) => fixtureGit(cwd, ...arguments_).trim();

test("real git: a worktree is made from the remote's default, excludes a file, and is attached again after its folder is deleted", async () => {
  const remote = join(scratch, "remote");
  const clone = join(scratch, "clone");
  run(scratch, "init", "-q", "-b", "develop", remote);
  run(remote, "commit", "-q", "--allow-empty", "-m", "on develop");
  run(scratch, "clone", "-q", remote, clone);
  const path = worktreePath(join(scratch, "worktrees"), "NBF-1", "repo-a");
  const spec = { repo: "repo-a", clone, path, branch: "nbf-1-fix" };
  const made = await addWorktree(spec, defaultGit);
  assert.equal(made.base, "develop");
  await excludeFromGit(path, ".generated", { git: defaultGit });
  assert.match(readFileSync(join(clone, ".git", "info", "exclude"), "utf8"), /^\.generated$/m);
  run(path, "checkout", "-q", "--detach");
  run(path, "commit", "-q", "--allow-empty", "-m", "on no branch");
  const head = run(path, "rev-parse", "HEAD");
  rmSync(path, { recursive: true });
  const again = await addWorktree(spec, defaultGit);
  assert.deepEqual([again.reattached, again.pinned], [0, `refs/salvage/detached-${head}`]);
  assert.equal(run(clone, "rev-parse", again.pinned!), head);
});
