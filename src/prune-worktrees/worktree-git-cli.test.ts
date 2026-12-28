/**
 * The adapter's own words to git, and what it makes of an answer that did not come: a stand-in runner, so no program starts.
 * The contract (`worktree-git*.e2e.test.ts`) asks a real git; this holds the arguments word for word, `--force` included in nothing.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { fakeRunner } from "./git-run-fixture.ts";
import type { WorktreeGit } from "./index.types.ts";
import { cliWorktreeGit } from "./worktree-git-cli.ts";

test("every question and act runs git with the same arguments, in the directory it asks about", () => {
  const { run, asked } = fakeRunner();
  const git = cliWorktreeGit("/repo", run);
  askEverything(git);
  assert.deepEqual(asked, [
    "/repo: worktree list --porcelain",
    "/repo: rev-list --first-parent origin/main",
    "/repo: rev-parse --verify refs/heads/b",
    "/repo: merge-base --is-ancestor b origin/main",
    "/repo: cherry origin/main b",
    "/repo: rev-list --count origin/main..b",
    "/authority: check-ignore -q -- p",
    "/tree: merge-base --is-ancestor HEAD origin/main",
    "/tree: status --porcelain -z",
    "/tree: status --porcelain",
    "/tree: diff --shortstat HEAD",
    "/tree: rev-parse --absolute-git-dir",
    "/tree: rev-parse --abbrev-ref HEAD",
    "/tree: rev-parse HEAD",
    "/tree: rev-parse --verify --quiet HEAD^{commit}",
    "/repo: rev-parse --verify --quiet r^{commit}",
    "/repo: rev-parse --verify c^{tree}",
    "/repo: for-each-ref --format=%(refname) %(objectname) %(tree) %(parent) refs/salvage/n-*",
    "/tree: -c user.name=prune-worktrees -c user.email=prune-worktrees@localhost stash create",
    "/repo: check-ref-format refs/salvage/n-1",
    "/repo: update-ref refs/salvage/n-1 c ",
    "/tree: diff --quiet c",
    "/tree: reset --hard --quiet HEAD",
    "/tree: clean -fdx -- a b",
    "/repo: worktree remove /tree",
    "/repo: worktree list --porcelain",
    "/repo: merge-base --is-ancestor c origin/main",
    "/repo: worktree prune",
    "/repo: worktree lock --reason why /tree",
    "/repo: worktree unlock /tree",
  ]);
});

function askEverything(git: WorktreeGit): void {
  askRepository(git);
  askTree(git);
  actOn(git);
  askRegister(git);
}

function askRegister(git: WorktreeGit): void {
  git.registrations();
  git.commitMergeStatus("c");
  git.pruneRegistrations();
  git.lockTree("/tree", "why");
  git.unlockTree("/tree");
}

function askRepository(git: WorktreeGit): void {
  git.worktrees();
  git.mainLine();
  git.branchMergeStatus("b");
  git.equivalentOnMain("b");
  git.commitsAhead("b");
  git.ignoredState("/authority", "p");
}

function askTree(git: WorktreeGit): void {
  git.headMergeStatus("/tree");
  git.statusOf("/tree");
  git.changedFileCount("/tree");
  git.lineChanges("/tree");
  git.gitDirOf("/tree");
  git.branchState("/tree");
  git.headSha("/tree");
}

function actOn(git: WorktreeGit): void {
  git.commitOfHead("/tree");
  git.commitOfRef("r");
  git.treeOf("c");
  git.refsMatching("refs/salvage/n-*");
  git.stashCreate("/tree");
  git.createRef("refs/salvage/n-1", "c");
  git.equalsCommit("/tree", "c");
  git.resetToHead("/tree");
  git.cleanPaths("/tree", ["a", "b"]);
  git.removeTree("/tree");
}

test("a read whose git fails answers that it could not ask, never an empty answer", () => {
  const git = cliWorktreeGit("/repo", fakeRunner({ fails: () => 128 }).run);
  assert.deepEqual([git.mainLine(), git.statusOf("/t"), git.changedFileCount("/t"), git.lineChanges("/t")], [null, "unknown", "unknown", "unknown"]);
  assert.deepEqual([git.equivalentOnMain("b"), git.commitsAhead("b"), git.ignoredState("/a", "p")], ["unknown", "unknown", "unknown"]);
  assert.deepEqual([git.gitDirOf("/t"), git.branchState("/t"), git.headSha("/t"), git.headMergeStatus("/t")], ["unknown", "unknown", "unknown", "unknown"]);
  assert.equal(git.equalsCommit("/t", "c"), false);
  assert.throws(() => git.worktrees());
});

test("a git directory, a branch state or a commit that comes back empty is unknown, so its tree is kept", () => {
  const git = cliWorktreeGit("/repo", fakeRunner({ prints: () => "\n" }).run);
  assert.deepEqual([git.gitDirOf("/t"), git.branchState("/t"), git.headSha("/t")], ["unknown", "unknown", "unknown"]);
});

test("the adapter parses what git prints into facts", () => {
  const answers: Record<string, string> = {
    "rev-list --first-parent origin/main": "one\ntwo\n",
    "cherry origin/main b": "- a\n+ b\n",
    "rev-list --count origin/main..b": "3\n",
    "status --porcelain": " M a\n?? b\n",
    "diff --shortstat HEAD": " 1 file changed, 4 insertions(+), 2 deletions(-)\n",
    "status --porcelain -z": " M a\0?? b b\0 A c\0",
    "rev-parse --abbrev-ref HEAD": "HEAD\n",
  };
  const git = cliWorktreeGit("/repo", fakeRunner({ prints: (command) => answers[command] }).run);
  assert.deepEqual(git.mainLine(), new Set(["one", "two"]));
  assert.deepEqual(git.equivalentOnMain("b"), [true, false]);
  assert.deepEqual([git.commitsAhead("b"), git.changedFileCount("/t"), git.branchState("/t")], [3, 1, false]);
  assert.deepEqual(git.lineChanges("/t"), { insertions: 4, deletions: 2 });
  assert.deepEqual(git.statusOf("/t"), [
    { path: "a", untracked: false, intentToAdd: false }, { path: "b b", untracked: true, intentToAdd: false }, { path: "c", untracked: false, intentToAdd: true },
  ]);
});

test("the adapter reads each registration's commit, lock and prunable mark", () => {
  const listed = "worktree /a\nHEAD 111\nbranch refs/heads/b\n\nworktree /c\nHEAD 222\ndetached\nlocked\n\nworktree /d\nHEAD 333\ndetached\nlocked on a stick\n\nworktree /e\nHEAD 444\ndetached\nprunable gitdir file points to non-existent location\n";
  const git = cliWorktreeGit("/repo", fakeRunner({ prints: () => listed }).run);
  assert.deepEqual(git.registrations(), [
    { path: "/a", branch: "b", head: "111", locked: null, prunable: false },
    { path: "/c", branch: null, head: "222", locked: "", prunable: false },
    { path: "/d", branch: null, head: "333", locked: "on a stick", prunable: false },
    { path: "/e", branch: null, head: "444", locked: null, prunable: true },
  ]);
});
