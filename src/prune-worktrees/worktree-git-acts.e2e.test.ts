/**
 * The contract of `WorktreeGit`, part 3 of 3, what it writes and removes: one list of cases, run against git and against the in-memory stand-in.
 * The cases share one repository per world and run in order.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { present } from "../lib/present.ts";
import type { ErrorWithStderr } from "./index.types.ts";
import { contract } from "./worktree-git-contract-fixture.ts";
import type { Scene } from "./worktree-git-contract-fixture.types.ts";

function arrange(scene: Scene) {
  const dirty = scene.addTree("dirty");
  scene.write(dirty, "app.txt", "one\nan edit\n");
  const ita = scene.addTree("ita");
  scene.intentToAdd(ita, "later.txt");
  const clean = scene.addTree("clean");
  return { dirty, ita, clean, missing: join(scene.root, "no-such-tree"), made: new Map<string, string>() };
}

contract(arrange, [
  ["stashCreate() commits the tracked changes on HEAD, prints nothing for none, and throws for an intent to add", ({ git }, facts) => {
    const stash = git.stashCreate(facts.dirty);
    facts.made.set("stash", stash);
    assert.equal(git.commitOfRef(stash), stash);
    assert.equal(git.stashCreate(facts.clean), "");
    assert.throws(() => git.stashCreate(facts.ita), (error: ErrorWithStderr) => /not uptodate/.test(String(error.stderr)));
    assert.deepEqual(git.statusOf(facts.dirty).length, 1, "and the tree keeps its edit");
  }],
  ["createRef() makes a ref that reads back, and refuses one that exists or a name git does not allow", ({ git }, facts) => {
    git.createRef("refs/salvage/x-1", present(facts.made.get("stash"), "the commit the fixture made as stash"));
    assert.equal(git.commitOfRef("refs/salvage/x-1"), present(facts.made.get("stash"), "the commit the fixture made as stash"));
    assert.throws(() => git.createRef("refs/salvage/x-1", present(facts.made.get("stash"), "the commit the fixture made as stash")));
    assert.throws(() => git.createRef("refs/salvage/bad..name", present(facts.made.get("stash"), "the commit the fixture made as stash")));
  }],
  ["refsMatching() gives each ref its commit, tree and first parent", ({ git }, facts) => {
    const expected = { ref: "refs/salvage/x-1", commit: present(facts.made.get("stash"), "the commit the fixture made as stash"), tree: git.treeOf(present(facts.made.get("stash"), "the commit the fixture made as stash")), parent: git.commitOfHead(facts.dirty) };
    assert.deepEqual(git.refsMatching("refs/salvage/x-*"), [expected]);
    assert.deepEqual(git.refsMatching("refs/salvage/none-*"), []);
  }],
  ["equalsCommit() is true while the tracked files match, and false for a newer edit or a tree it cannot read", (scene, facts) => {
    const matchingStash = present(facts.made.get("stash"), "the commit the fixture made as stash");
    assert.equal(scene.git.equalsCommit(facts.dirty, matchingStash), true);
    scene.write(facts.dirty, "app.txt", "one\nan edit\nand one since\n");
    const outdatedStash = present(facts.made.get("stash"), "the commit the fixture made as stash");
    assert.equal(scene.git.equalsCommit(facts.dirty, outdatedStash), false);
    const stashForMissingTree = present(facts.made.get("stash"), "the commit the fixture made as stash");
    assert.equal(scene.git.equalsCommit(facts.missing, stashForMissingTree), false);
  }],
  ["removeTree() refuses a tree with changes, the primary, and what is no tree", ({ git, root }, facts) => {
    assert.throws(() => git.removeTree(facts.dirty));
    assert.throws(() => git.removeTree(root));
    assert.throws(() => git.removeTree(facts.missing));
    assert.equal(existsSync(facts.dirty), true);
  }],
  ["resetToHead() discards the tracked changes", ({ git }, facts) => {
    git.resetToHead(facts.dirty);
    assert.deepEqual(git.statusOf(facts.dirty), []);
    assert.equal(readFileSync(join(facts.dirty, "app.txt"), "utf8"), "one\n");
    assert.throws(() => git.resetToHead(facts.missing));
  }],
  ["cleanPaths() deletes the ignored paths it is given", (scene, facts) => {
    scene.write(facts.clean, "node_modules/pkg.js", "ignored\n");
    scene.git.cleanPaths(facts.clean, ["node_modules"]);
    assert.equal(existsSync(join(facts.clean, "node_modules")), false);
    assert.throws(() => scene.git.cleanPaths(facts.missing, ["node_modules"]));
  }],
  ["a tree whose branch ref is deleted reads as changed, and its HEAD does not resolve", (scene, facts) => {
    scene.deleteRef("refs/heads/agent/ita");
    assert.equal(scene.git.statusOf(facts.ita).length > 1, true);
    assert.throws(() => scene.git.commitOfHead(facts.ita));
  }],
  ["removeTree() removes a clean tree from the disk and from the list", ({ git }, facts) => {
    git.removeTree(facts.clean);
    assert.equal(existsSync(facts.clean), false);
    assert.equal(git.worktrees().some((entry) => entry.path === facts.clean), false);
  }],
]);
