// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- every case is given what it reads, and no GitHub account is what this file tests
/**
 * Whether a worktree is clean, read four ways over a real scratch tree: a one-way check is exactly what a fake `run` cannot catch.
 */
import { afterEach, test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { worktreeCleanliness } from "../../row-claim-program.ts";
import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { forgetActivation } from "../../plugins/active.ts";
import type { WorktreeWhy } from "./clean-tree.types.ts";

afterEach(() => forgetActivation());

const CLEAN_BRANCH = "agent/clean-respawn-2842";

function assertWorktreeReadsFourWays(fx: ReturnType<typeof scratchTree>) {
  assert.deepEqual(worktreeCleanliness({ worktree: fx.tree, branch: CLEAN_BRANCH }), { clean: true },
    "CONTROL: a fresh tree at origin/main, stamped, is clean -- the stamp is this tree's marker (the scratch repo has no .gitignore for it) and is not dirt");
  const why = () => (worktreeCleanliness({ worktree: fx.tree, branch: CLEAN_BRANCH }) as WorktreeWhy).why;

  writeFileSync(join(fx.tree, "tracked.txt"), "two\n");
  assert.match(String(why()), /uncommitted changes to tracked files \(.*tracked\.txt/, "way 1: a tracked file modified");
  fx.git("checkout", "--quiet", "--", "tracked.txt");

  writeFileSync(join(fx.tree, "new.txt"), "x\n");
  assert.match(String(why()), /untracked files \(\?\? new\.txt/, "way 2: an untracked file");
  rmSync(join(fx.tree, "new.txt"));
  assert.equal(why(), undefined, "CONTROL: both dirt readings clear when the dirt does");

  writeFileSync(join(fx.tree, "tracked.txt"), "three\n");
  fx.git("commit", "--quiet", "-am", "unpushed");
  assert.match(String(why()), /HEAD is 1 commit\(s\) ahead of origin\/main/, "way 3: a commit ahead of origin/main");

  fx.git("checkout", "--quiet", "--detach", "origin/main");
  assert.match(String(why()), /branch `agent\/clean-respawn-2842`'s tip is not an ancestor of origin\/main/,
    "way 4: a HEAD-only reading calls this tree clean; the branch tip says otherwise");
  assert.deepEqual(worktreeCleanliness({ worktree: fx.tree }), { clean: true }, "no branch named and none attached -- nothing to read");
}

/**
 * REAL git on a scratch origin, clone and worktree, because a clean-check that reads only one of the four ways is exactly what a fake `run` cannot catch.
 * @param cwd the tree git runs in
 * @param arguments_ its arguments
 */
const git = (cwd: string, ...arguments_: string[]) => fixtureGit(cwd, ...arguments_);

function scratchTree() {
  const root = mkdtempSync(join(tmpdir(), "a11y-clean-tree-"));
  git(root, "init", "--quiet", "--bare", "-b", "main", "origin.git");
  git(root, "clone", "--quiet", "origin.git", "main-clone");
  const clone = join(root, "main-clone");
  writeFileSync(join(clone, "tracked.txt"), "one\n");
  git(clone, "add", "tracked.txt");
  git(clone, "commit", "--quiet", "-m", "base");
  git(clone, "push", "--quiet", "origin", "HEAD:main");
  git(clone, "fetch", "--quiet", "origin");
  const tree = join(root, "wt-2842");
  git(clone, "worktree", "add", "--quiet", "-b", CLEAN_BRANCH, tree, "origin/main");
  writeFileSync(join(tree, ".a11y-owner"), "worker-2842\n");
  return { root, tree, git: (...arguments_: string[]) => git(tree, ...arguments_) };
}

test("#2842 `worktreeCleanliness` reads FOUR ways, and each one alone is refused under its own name (a one-way check is caught)", () => {
  const fx = scratchTree();
  try {
    assertWorktreeReadsFourWays(fx);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});
