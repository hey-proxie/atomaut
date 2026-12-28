/**
 * The contract of `WorktreeGit`, its register: what git still lists when a tree's folder or `.git` file is gone, and what its prune takes away. Run against git and against the in-memory stand-in.
 * The cases share one repository per world and run in order.
 */
import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";

import { contract } from "./worktree-git-contract-fixture.ts";
import type { Scene } from "./worktree-git-contract-fixture.types.ts";

function arrange(scene: Scene) {
  const gone = scene.addTree("gone", { detached: true });
  scene.write(gone, "app.txt", "one\nstaged\n");
  scene.stage(gone, "app.txt");
  const unlinked = scene.addTree("unlinked");
  const locked = scene.addTree("locked");
  scene.git.lockTree(locked, "on a stick");
  for (const path of [gone, locked, join(unlinked, ".git")]) rmSync(path, { recursive: true, force: true });
  return { gone, unlinked, locked };
}

const registered = ({ git }: Scene, path: string) => git.registrations().find((each) => each.path === path);

contract(arrange, [
  ["registrations() gives each tree its commit, its lock and whether git would prune it", (scene, facts) => {
    const head = scene.git.commitOfRef("refs/remotes/origin/main");
    assert.deepEqual(registered(scene, facts.gone), { path: facts.gone, branch: null, head, locked: null, prunable: true });
    assert.deepEqual(registered(scene, facts.unlinked), { path: facts.unlinked, branch: "agent/unlinked", head, locked: null, prunable: true });
    assert.deepEqual(registered(scene, facts.locked), { path: facts.locked, branch: "agent/locked", head, locked: "on a stick", prunable: false });
  }],
  ["a tree whose folder is gone cannot be asked about, but its commit can", ({ git }, facts) => {
    assert.equal(git.headMergeStatus(facts.gone), "unknown");
    assert.equal(git.statusOf(facts.gone), "unknown");
    assert.equal(git.commitMergeStatus(git.commitOfRef("refs/remotes/origin/main")), "merged");
  }],
  ["indexCommit() commits what a gone tree had staged, on its commit, and gives nothing for an index that stages none", ({ git }, facts) => {
    const head = git.commitOfRef("refs/remotes/origin/main");
    const staged = git.indexCommit(facts.gone, head);
    assert.notEqual(git.treeOf(staged), git.treeOf(head));
    assert.equal(git.indexCommit(facts.unlinked, head), "");
  }],
  ["pruneRegistrations() takes every unlocked prunable one and leaves a locked one", (scene, facts) => {
    scene.git.lockTree(facts.unlinked, "shield");
    scene.git.pruneRegistrations();
    assert.equal(registered(scene, facts.gone), undefined);
    assert.equal(registered(scene, facts.unlinked)?.locked, "shield");
    assert.equal(registered(scene, facts.locked)?.locked, "on a stick");
    assert.equal(existsSync(facts.unlinked), true);
  }],
  ["unlockTree() takes the lock off, and lockTree() refuses what is no tree", ({ git, root, ...rest }, facts) => {
    git.unlockTree(facts.unlinked);
    assert.equal(registered({ git, root, ...rest }, facts.unlinked)?.locked, null);
    assert.throws(() => git.lockTree(join(root, "no-such-tree"), "x"));
  }],
]);
