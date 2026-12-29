/**
 * TEST SUPPORT: what `WorktreeGit` reads for a salvage, writes and removes, done to the in-memory data and its folders.
 */
import { rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { present } from "../lib/present.ts";
import type { MemoryState, MemoryTree, TreeActs } from "./index.types.ts";
import { commitIn, filesAt, headOf, isUnlinked, refSha, touch, trackedFiles, treeAt, treeObject } from "./worktree-git-memory-state.ts";

export function memoryActs(state: MemoryState): TreeActs {
  return { ...commitReads(state), ...salvageWrites(state), ...treeWrites(state), ...registerWrites(state) };
}

function commitReads(state: MemoryState): Pick<TreeActs, "commitOfHead" | "commitOfRef" | "treeOf" | "refsMatching"> {
  return {
    commitOfHead: (path) => resolved(headOf(state, treeAt(state, path))),
    commitOfRef: (rev) => (state.commits.has(rev) ? rev : refSha(state, rev)),
    treeOf: (commit) => treeObject(filesAt(state, commit)),
    refsMatching: (pattern) => [...state.refs].filter(([ref]) => ref.startsWith(pattern.replace(/\*$/, "")))
      .map(([ref, commit]) => ({ ref, commit, tree: treeObject(filesAt(state, commit)), parent: present(state.commits.get(commit), "the commit the ref is at").parents[0] })),
  };
}

function resolved(commit: string | undefined): string {
  if (commit === undefined) throw new Error("fatal: HEAD does not resolve");
  return commit;
}

function salvageWrites(state: MemoryState): Pick<TreeActs, "stashCreate" | "indexCommit" | "createRef" | "equalsCommit"> {
  return {
    stashCreate: (path) => stashCreate(state, path),
    indexCommit: (path, head) => indexCommit(state, path, head),
    createRef: (ref, commit) => createRef(state, ref, commit),
    equalsCommit: (path, commit) => {
      const tree = state.trees.get(path);
      return tree !== undefined && treeObject(trackedFiles(state, tree)) === treeObject(filesAt(state, commit));
    },
  };
}

function stashCreate(state: MemoryState, path: string): string {
  const tree = treeAt(state, path);
  const intended = [...tree.changes].find(([, change]) => change.intentToAdd);
  if (intended !== undefined) throw unpinnable(intended[0]);
  const isTracked = tree.changes.values().some((change) => !change.untracked);
  return isTracked ? commitIn(state, { parents: [present(headOf(state, tree), "the commit the stashed tree is at")], files: trackedFiles(state, tree), patch: "" }) : "";
}

function indexCommit(state: MemoryState, path: string, head: string): string {
  const staged = [...treeAt(state, path).changes].filter(([, change]) => change.staged).map(([file, { content }]): [string, string] => [file, content]);
  return staged.length === 0 ? "" : commitIn(state, { parents: [head], files: { ...filesAt(state, head), ...Object.fromEntries(staged) }, patch: "" });
}

function createRef(state: MemoryState, ref: string, commit: string): void {
  if (!ref.startsWith("refs/") || ref.includes("..")) throw new Error(`fatal: '${ref}' is not a valid ref name`);
  if (state.refs.has(ref)) throw new Error(`fatal: cannot lock ref '${ref}': reference already exists`);
  state.refs.set(ref, commit);
}

const unpinnable = (file: string): Error => Object.assign(new Error("Command failed: git stash create"), {
  stderr: `error: Entry '${file}' not uptodate. Cannot merge.\nCannot save the current worktree state\n`,
});

function treeWrites(state: MemoryState): Pick<TreeActs, "resetToHead" | "cleanPaths" | "removeTree"> {
  return {
    resetToHead: (path) => resetToHead(state, path),
    cleanPaths: (path, paths) => cleanPaths(treeAt(state, path), paths),
    removeTree: (path) => removeTree(state, path),
  };
}

function registerWrites(state: MemoryState): Pick<TreeActs, "pruneRegistrations" | "lockTree" | "unlockTree"> {
  return {
    pruneRegistrations: () => pruneRegistrations(state),
    lockTree: (path, reason) => lockTree(state, path, reason),
    unlockTree: (path) => { delete treeAt(state, path).locked; },
  };
}

function pruneRegistrations(state: MemoryState): void {
  const unlinkedTrees = state.trees.values().filter((each) => each.locked === undefined && isUnlinked(state, each));
  for (const tree of unlinkedTrees) forget(state, tree);
}

function forget(state: MemoryState, tree: MemoryTree): void {
  rmSync(tree.gitDir, { recursive: true, force: true });
  state.trees.delete(tree.path);
}

/** As git, which cannot find a worktree behind a folder it may not search: a `path` of `state` that cannot be asked about throws instead of being locked for `reason`. */
function lockTree(state: MemoryState, path: string, reason: string): void {
  const tree = treeAt(state, path);
  if (tree.locked !== undefined) throw new Error(`fatal: '${path}' is already locked`);
  statSync(path, { throwIfNoEntry: false });
  tree.locked = reason;
}

function cleanPaths(tree: MemoryTree, paths: string[]): void {
  for (const each of paths) {
    tree.changes.delete(each);
    rmSync(join(tree.path, each), { recursive: true, force: true });
  }
}

function resetToHead(state: MemoryState, path: string): void {
  const tree = treeAt(state, path);
  const committed = filesAt(state, headOf(state, tree));
  const tracked = [...tree.changes].filter(([, change]) => !change.untracked);
  for (const [file] of tracked) {
    writeFileSync(join(path, file), committed[file] ?? "");
    tree.changes.delete(file);
  }
  touch(tree);
}

/** As `git worktree remove` without `--force`: the tree at `path` of `state` is refused when it is the primary or holds changes. */
function removeTree(state: MemoryState, path: string): void {
  const tree = treeAt(state, path);
  if (path === state.root) throw new Error(`fatal: '${path}' is a main working tree`);
  if (tree.changes.size > 0) throw new Error(`fatal: '${path}' contains modified or untracked files, use --force to delete it`);
  rmSync(path, { recursive: true, force: true });
  rmSync(tree.gitDir, { recursive: true, force: true });
  state.trees.delete(path);
}
