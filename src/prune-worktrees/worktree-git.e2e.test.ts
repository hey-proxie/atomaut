/**
 * The contract of `WorktreeGit`, part 1 of 3, its questions of history: one list of cases, run against git and against the in-memory stand-in.
 * The last case takes `origin/main` away, which is how each question is made to fail.
 */
import assert from "node:assert/strict";
import { join } from "node:path";

import { isPrimaryWorktree } from "../lib/git/primary-worktree.ts";
import { contract } from "./worktree-git-contract-fixture.ts";
import type { Scene } from "./worktree-git-contract-fixture.types.ts";

function arrange(scene: Scene) {
  const [merged, mergedSha] = committed(scene, "merged");
  const [picked, pickedSha] = committed(scene, "picked");
  const mainTip = scene.mergeIntoMain(mergedSha);
  scene.cherryPickIntoMain(pickedSha);
  const [ahead] = committed(scene, "ahead");
  const detached = scene.addTree("detached", { detached: true });
  return { merged, mergedSha, mainTip, ahead, picked, detached };
}

/** A tree of `scene` called `name` with one commit of its own, and that commit. */
function committed(scene: Scene, name: string): [string, string] {
  const path = scene.addTree(name);
  scene.write(path, `${name}.txt`, `${name}\n`);
  return [path, scene.commit(path)];
}

contract(arrange, [
  ["worktrees() names the primary first, then every tree with its branch or none", ({ git, root }, facts) => {
    const listed = git.worktrees();
    assert.equal(listed[0].path, root);
    assert.deepEqual(listed.map(({ path, branch, detached }) => [path, branch, detached]).toSorted((a, b) => (String(a) < String(b) ? -1 : (String(a) > String(b) ? 1 : 0))), [
      [root, "main", false], [facts.merged, "agent/merged", false], [facts.ahead, "agent/ahead", false],
      [facts.picked, "agent/picked", false], [facts.detached, null, true],
    ].toSorted((a, b) => (String(a) < String(b) ? -1 : (String(a) > String(b) ? 1 : 0))));
    assert.equal(isPrimaryWorktree(root), true);
    assert.equal(isPrimaryWorktree(facts.merged), false);
  }],
  ["mainLine() holds main's own commits, not the tip a merge brought in", ({ git }, facts) => {
    const line = git.mainLine();
    assert.equal(line?.has(facts.mainTip), true);
    assert.equal(line?.has(facts.mergedSha), false);
  }],
  ["branchMergeStatus() answers merged, not-merged, and merged for a branch that is gone", ({ git }) => {
    assert.equal(git.branchMergeStatus("agent/merged"), "merged");
    assert.equal(git.branchMergeStatus("agent/ahead"), "not-merged");
    assert.equal(git.branchMergeStatus("agent/no-such-branch"), "merged");
  }],
  ["headMergeStatus() answers for the commit a tree is at", ({ git }, facts) => {
    assert.equal(git.headMergeStatus(facts.detached), "merged");
    assert.equal(git.headMergeStatus(facts.ahead), "not-merged");
  }],
  ["equivalentOnMain() tells a cherry-picked commit from a new one, and a branch it cannot ask about", ({ git }) => {
    assert.deepEqual(git.equivalentOnMain("agent/picked"), [true]);
    assert.deepEqual(git.equivalentOnMain("agent/ahead"), [false]);
    assert.equal(git.equivalentOnMain("agent/no-such-branch"), "unknown");
  }],
  ["commitsAhead() counts what main lacks, and answers unknown rather than 0", ({ git }) => {
    assert.equal(git.commitsAhead("agent/ahead"), 1);
    assert.equal(git.commitsAhead("agent/merged"), 0);
    assert.equal(git.commitsAhead("agent/no-such-branch"), "unknown");
  }],
  ["a tree that does not exist has no merge status", ({ git, root }) => {
    assert.equal(git.headMergeStatus(join(root, "no-such-tree")), "unknown");
  }],
  ["with no origin/main every question of history answers that it could not ask", ({ git, forgetMain }, facts) => {
    forgetMain();
    assert.equal(git.mainLine(), null);
    assert.equal(git.branchMergeStatus("agent/ahead"), "unknown");
    assert.equal(git.headMergeStatus(facts.detached), "unknown");
    assert.equal(git.equivalentOnMain("agent/picked"), "unknown");
    assert.equal(git.commitsAhead("agent/ahead"), "unknown");
  }],
]);
