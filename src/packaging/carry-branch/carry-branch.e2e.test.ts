// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- real git, in repositories this file builds in its own temporary directory; nothing reaches a network remote
/**
 * #656 demonstrated against a REAL held branch: a bare `origin`, a `primary` checkout and an `owner` linked worktree that holds the branch, with the carry's
 * own defaults. `carry-branch.test.ts` holds every decision of the carry over the in-memory git.
 * `sandboxGitEnvironment` scrubs `GIT_*` throughout, since `cwd` is not isolation for a spawned git process, `GIT_DIR` is.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { carryBranch } from "../../worktree/carry-branch.ts";
import { REMOVAL_LOG_ENV } from "../../worktree/worktree-removal.ts";
import type { CarriedDiffstat } from "./carry-branch.types.ts";

process.env[REMOVAL_LOG_ENV] = join(temporaryDirectoryForFile("carry-removal-log-"), "worktree-removals");

const parent = tmpdir();
const root = realpathSync(mkdtempSync(join(parent, "carry-branch-e2e-")));
after(() => rmSync(root, { recursive: true, force: true }));
const origin = join(root, "origin.git");
const primary = join(root, "primary");
const branch = "agent/held-branch-test";

function build(): void {
  fixtureGit(root, "init", "--quiet", "--bare", "-b", "main", origin);
  fixtureGit(root, "clone", "--quiet", origin, primary);
  commit("README.md");
  fixtureGit(primary, "push", "-q", "-u", "origin", "main");
  fixtureGit(primary, "checkout", "-q", "-b", branch);
  commit("owner-work.txt");
  fixtureGit(primary, "push", "-q", "-u", "origin", branch);
  fixtureGit(primary, "checkout", "-q", "main");
  fixtureGit(primary, "worktree", "add", "-q", join(root, "owner"), branch);
}

function commit(file: string): void {
  writeFileSync(join(primary, file), `${file}\n`);
  fixtureGit(primary, "add", file);
  fixtureGit(primary, "commit", "-q", "-m", file);
}

build();

test("REPRODUCES THE #614 COLLISION: an ordinary (non-detached) worktree add for the SAME branch name "
  + "is refused, by git itself, exactly as the issue's own header quotes", () => {
  assert.throws(() => fixtureGit(primary, "worktree", "add", join(root, "colliding"), branch),
    /already used by worktree/,
    "this is the premise #656 exists to work around -- if git ever stops refusing this, the whole "
    + "row's reason for existing needs re-examining");
});

test("real git: the carry merges origin/main into the held branch and pushes it, leaving the owner's tree alone", () => {
  commit("main-moved-on.txt");
  fixtureGit(primary, "push", "-q", "origin", "main");
  const held = fixtureGit(join(root, "owner"), "rev-parse", "HEAD");
  const result = carryBranch(primary, branch);
  assert.equal(result.carried, true, JSON.stringify(result));
  assert.match((result as CarriedDiffstat).diffstat, /main-moved-on\.txt/);
  assert.match(fixtureGit(origin, "ls-tree", "-r", "--name-only", branch), /main-moved-on\.txt[\s\S]*owner-work\.txt/);
  assert.equal(fixtureGit(join(root, "owner"), "rev-parse", "HEAD"), held);
  assert.equal(fixtureGit(primary, "worktree", "list", "--porcelain").split("worktree ").length, 3, "the scratch tree is gone");
});
