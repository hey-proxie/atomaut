// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- real git in temporary directories this file makes; nothing reaches a network remote
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { copiedRepository } from "./copied-repository-fixture.ts";
import { fixtureGit } from "../git/git-fixture.ts";

const builds = { made: 0 };

/** A bare origin, a clone of it with a linked worktree, and a symlink into the folder: each way a copy could still reach the original. */
const copy = copiedRepository("copied-repository-", (root) => {
  builds.made += 1;
  const origin = join(root, "origin.git");
  const clone = join(root, "clone");
  const tree = join(root, "tree");
  fixtureGit(root, "init", "-q", "--bare", "-b", "main", origin);
  fixtureGit(root, "clone", "-q", origin, clone);
  fixtureGit(clone, "commit", "-q", "--allow-empty", "-m", "base");
  fixtureGit(clone, "push", "-q", "origin", "HEAD:main");
  fixtureGit(clone, "worktree", "add", "-q", "-b", "side", tree);
  mkdirSync(join(root, "shared"));
  writeFileSync(join(root, "shared", "kept.txt"), "original\n");
  symlinkSync(join(root, "shared"), join(tree, "link"));
  return { root, origin, clone, trees: [tree], head: fixtureGit(clone, "rev-parse", "HEAD").trim() };
});

function changeEverything(repository: ReturnType<typeof copy>) {
  const { clone } = repository;
  const [tree] = repository.trees;
  writeFileSync(join(tree, "link", "kept.txt"), "changed\n");
  writeFileSync(join(tree, "new.txt"), "new\n");
  fixtureGit(tree, "add", "new.txt");
  fixtureGit(tree, "commit", "-q", "-m", "only in this copy");
  fixtureGit(tree, "push", "-q", "origin", "HEAD:main");
  fixtureGit(clone, "worktree", "add", "-q", "-b", "another", join(clone, "..", "another"));
}

function assertAsBuilt(each: ReturnType<typeof copy>, head: string, state = stateOf(each)) {
  assert.equal(state.main, head);
  assert.equal(state.shared, "original\n");
  assert.equal(existsSync(join(each.root, "another")), false);
  assert.equal(existsSync(join(each.trees[0], "new.txt")), false);
}

function stateOf(repository: ReturnType<typeof copy>) {
  const { clone } = repository;
  const [tree] = repository.trees;
  return {
    main: mainOf(repository),
    worktrees: fixtureGit(clone, "worktree", "list", "--porcelain"),
    remote: fixtureGit(clone, "remote", "get-url", "origin").trim(),
    shared: readFileSync(join(tree, "link", "kept.txt"), "utf8"),
  };
}

function mainOf({ origin }: ReturnType<typeof copy>): string {
  return fixtureGit(origin, "rev-parse", "main").trim();
}

test("a change in one copy is seen in no other copy, taken before or after it, and the setup runs once", () => {
  const first = copy();
  const second = copy();
  const untouched = stateOf(second);
  changeEverything(first);
  const later = copy();
  assert.equal(builds.made, 1);
  assert.notEqual(mainOf(first), first.head, "the change is real: the first copy's origin moved");
  const after = stateOf(second);
  assert.deepEqual(after, untouched);
  assertAsBuilt(second, first.head, after);
  assertAsBuilt(later, first.head);
});

test("a copy's worktree, remote and returned paths all name the copy, never the folder it was copied from", () => {
  const each = copy();
  const { worktrees, remote } = stateOf(each);
  assert.equal(remote, each.origin);
  assert.deepEqual(worktrees.match(/^worktree .*$/gm), [`worktree ${each.clone}`, `worktree ${each.trees[0]}`]);
  assert.equal(each.clone, join(each.root, "clone"));
  assert.doesNotMatch(readFileSync(join(each.trees[0], ".git"), "utf8"), /template-/);
  assert.equal(fixtureGit(each.trees[0], "status", "--porcelain"), "?? link\n", "the worktree reads through its rewritten pointer");
});
