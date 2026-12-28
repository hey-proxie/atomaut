/**
 * The contract of `WorktreeGit`, part 2 of 3, its questions of one tree: one list of cases, run against git and against the in-memory stand-in.
 * A tree that does not exist is how each question is made to fail.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { contract } from "./worktree-git-contract-fixture.ts";
import type { Scene } from "./worktree-git-contract-fixture.types.ts";
import type { EntryKind } from "./worktree-git-trees.types.ts";

function arrange(scene: Scene) {
  const clean = scene.addTree("clean");
  const dirty = scene.addTree("dirty");
  scene.write(dirty, "app.txt", "one\nan edit\n");
  scene.write(dirty, "new.txt", "never added\n");
  scene.write(dirty, "node_modules/pkg.js", "ignored\n");
  const ita = scene.addTree("ita");
  scene.intentToAdd(ita, "later.txt");
  const detached = scene.addTree("detached", { detached: true });
  return { clean, dirty, ita, detached, missing: join(scene.root, "no-such-tree") };
}

const entry = (path: string, kind: EntryKind = {}) => ({ path, untracked: false, intentToAdd: false, ...kind });

contract(arrange, [
  ["statusOf() lists tracked, untracked and intent-to-add entries, never ignored ones, and unknown is not empty", ({ git }, facts) => {
    assert.deepEqual(git.statusOf(facts.clean), []);
    assert.deepEqual(git.statusOf(facts.dirty), [entry("app.txt"), entry("new.txt", { untracked: true })]);
    assert.deepEqual(git.statusOf(facts.ita), [entry("later.txt", { intentToAdd: true })]);
    assert.equal(git.statusOf(facts.missing), "unknown");
  }],
  ["changedFileCount() counts tracked files only, and answers unknown rather than 0", ({ git }, facts) => {
    assert.equal(git.changedFileCount(facts.clean), 0);
    assert.equal(git.changedFileCount(facts.dirty), 1);
    assert.equal(git.changedFileCount(facts.ita), 1);
    assert.equal(git.changedFileCount(facts.missing), "unknown");
  }],
  ["lineChanges() counts the lines added and removed", ({ git }, facts) => {
    assert.deepEqual(git.lineChanges(facts.dirty), { insertions: 1, deletions: 0 });
    assert.equal(git.lineChanges(facts.missing), "unknown");
  }],
  ["ignoredState() answers yes, no, and that it could not ask", ({ git, root }, facts) => {
    assert.equal(git.ignoredState(root, "node_modules"), true);
    assert.equal(git.ignoredState(root, "new.txt"), false);
    assert.equal(git.ignoredState(facts.missing, "node_modules"), "unknown");
    assert.equal(git.ignoredState(root, "../../../etc/passwd"), "unknown");
  }],
  ["gitDirOf() is the private git directory, whose index moves with git activity", ({ git }, facts) => {
    const gitDirectory = git.gitDirOf(facts.clean);
    assert.equal(existsSync(join(gitDirectory, "index")), true);
    assert.equal(git.gitDirOf(facts.missing), "unknown");
  }],
  ["branchState() tells a branch from a detached HEAD", ({ git }, facts) => {
    assert.equal(git.branchState(facts.clean), true);
    assert.equal(git.branchState(facts.detached), false);
    assert.equal(git.branchState(facts.missing), "unknown");
  }],
  ["headSha() and commitOfHead() name the commit a tree is at", ({ git }, facts) => {
    const main = git.commitOfRef("refs/remotes/origin/main");
    assert.equal(git.headSha(facts.clean), main);
    assert.equal(git.commitOfHead(facts.detached), main);
    assert.equal(git.headSha(facts.missing), "unknown");
    assert.throws(() => git.commitOfHead(facts.missing));
  }],
  ["commitOfRef() and treeOf() resolve what is there and throw for what is not", ({ git }) => {
    const branch = git.commitOfRef("refs/heads/agent/clean");
    assert.equal(git.treeOf(branch), git.treeOf(git.commitOfRef("refs/heads/main")));
    assert.throws(() => git.commitOfRef("refs/heads/agent/no-such-branch"));
  }],
]);
