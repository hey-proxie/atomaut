/**
 * TEST SUPPORT: `WorktreeGit` held as plain data, for tests that start no program. Worktrees are real folders in a temporary directory, because the prune reads
 * files in them (records, stamps, the git directory's times); commits, statuses and refs are maps. It answers only what the port asks, and
 * `worktree-git-contract-fixture.ts` holds its answers to git's.
 */
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { present } from "../lib/present.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import type { MemoryCommit, MemoryState, MemoryTree, WorktreeGit } from "./index.types.ts";
import type { AddTreeOptions, FileWrite, TreeAddRequest, UntypedCall } from "./worktree-git-memory.types.ts";
import { memoryActs } from "./worktree-git-memory-acts.ts";
import { memoryReads } from "./worktree-git-memory-reads.ts";
import { BASE_FILES, commitIn, filesAt, headOf, isIgnoredByRules, MAIN, refSha, touch, treeAt } from "./worktree-git-memory-state.ts";

/** What a question that is made to fail answers; any method not named here throws the error. */
const FAILED_ANSWERS: Partial<Record<keyof WorktreeGit, unknown>> = {
  mainLine: null, branchMergeStatus: "unknown", commitMergeStatus: "unknown", headMergeStatus: "unknown", equivalentOnMain: "unknown", commitsAhead: "unknown", ignoredState: "unknown",
  statusOf: "unknown", changedFileCount: "unknown", lineChanges: "unknown", gitDirOf: "unknown", branchState: "unknown", headSha: "unknown", equalsCommit: false,
};

/** A primary with `origin/main` at its one commit, a tracked `app.txt`, and the real `.gitignore`'s two rules, held in memory. Its `fail` makes one question fail from there on. `root` is the folder it is made in, one removed after the test by default. */
export function memoryRepository(root: string = temporaryDirectory("prune-memory-")) {
  const state = newState(realpathSync(root));
  const failing = new Map<keyof WorktreeGit, Error>();
  const git = failable({ ...memoryReads(state), ...memoryActs(state) }, failing);
  return {
    root: state.root, git, ...treeSteps(state), ...historySteps(state), ...refReads(state),
    fail: (method: keyof WorktreeGit, error: Error = new Error("simulated")) => { failing.set(method, error); },
  };
}

export type MemoryRepository = ReturnType<typeof memoryRepository>;

function newState(root: string): MemoryState {
  const state: MemoryState = { root, commits: new Map(), refs: new Map(), trees: new Map(), ignored: new Set(["node_modules", ".a11y-owner"]) };
  mkdirSync(join(root, ".git"));
  const base = commitIn(state, { parents: [], files: { ...BASE_FILES }, patch: "" });
  state.refs.set("refs/heads/main", base);
  state.refs.set(MAIN, base);
  addTreeAt(state, { path: root, branch: "main", at: base });
  return state;
}

function addTreeAt(state: MemoryState, { path, branch, at }: TreeAddRequest): MemoryTree {
  const gitDirectory = join(state.root, ".git", "worktrees", String(state.trees.size));
  const tree: MemoryTree = { path, branch, detachedAt: at, gitDir: gitDirectory, changes: new Map() };
  state.trees.set(path, tree);
  mkdirSync(join(gitDirectory, "logs"), { recursive: true });
  const files = Object.entries(filesAt(state, at));
  for (const [file, content] of files) writeOnDisk(join(path, file), content);
  if (path !== state.root) writeFileSync(join(path, ".git"), `gitdir: ${gitDirectory}\n`);
  touch(tree);
  return tree;
}

function writeOnDisk(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/**
 * The steps that change a tree of `state`. `addTree` makes a worktree at `<root>/<name>`, cut from `origin/main` on the branch `agent/<name>` (a `detached` tree
 * has no branch). `write` writes a file, which makes no status entry when the ignore rules match it. `untracked` is a path the tree's own rules do not
 * ignore whatever the primary's say, a tree cut before a rule landed. `intentToAdd` is `git add -N`, `stash` is `git stash -u`, and `ignore` adds a rule.
 */
function treeSteps(state: MemoryState) {
  return {
    addTree: (name: string, { branch = `agent/${name}`, detached = false, at = refSha(state, MAIN) }: AddTreeOptions = {}): string => addWorktree(state, { path: join(state.root, name), branch: detached ? null : branch, at }), write: (path: string, file: string, content: string): void => {
      writeOnDisk(join(path, file), content);
      if (!isIgnoredByRules(state, file)) recordChange(state, path, { file, content });
    },
    untracked: (path: string, file: string) => treeAt(state, path).changes.set(file, { content: "", untracked: true, intentToAdd: false }),
    intentToAdd: (path: string, file: string): void => intentToAdd(treeAt(state, path), file),
    ignore: (name: string) => state.ignored.add(name), stash: (path: string): void => stash(treeAt(state, path)),
    stage: (path: string, file: string): void => { present(treeAt(state, path).changes.get(file), "the changed file to stage").staged = true; },
  };
}

function addWorktree(state: MemoryState, { path, branch, at }: TreeAddRequest): string {
  mkdirSync(path, { recursive: true });
  if (branch !== null) state.refs.set(`refs/heads/${branch}`, at);
  addTreeAt(state, { path, branch, at });
  return path;
}

function intentToAdd(tree: MemoryTree, file: string): void {
  const content = "not yet added\n";
  writeOnDisk(join(tree.path, file), content);
  tree.changes.set(file, { content, untracked: false, intentToAdd: true });
  touch(tree);
}

function stash(tree: MemoryTree): void {
  for (const file of tree.changes.keys()) rmSync(join(tree.path, file), { force: true });
  tree.changes.clear();
  touch(tree);
}

function recordChange(state: MemoryState, path: string, { file, content }: FileWrite): void {
  const tree = treeAt(state, path);
  const committed = filesAt(state, headOf(state, tree))[file];
  if (committed === content) tree.changes.delete(file);
  else tree.changes.set(file, { content, untracked: committed === undefined, intentToAdd: false });
}

/**
 * The steps that change history in `state`. `commit` commits everything written in a tree and moves its branch or detached HEAD there; `detach` is
 * `git checkout --detach`. `deleteRef` removes a ref under whatever has it checked out. `mergeIntoMain` puts a merge commit on main whose second parent is the given commit, and `cherryPickIntoMain` the same change
 * under a commit of its own; both move `origin/main` with main, as `setMain` moves it alone.
 */
function historySteps(state: MemoryState) {
  return {
    commit: (path: string): string => commitTree(state, treeAt(state, path)),
    detach: (path: string): void => detach(state, treeAt(state, path)),
    mergeIntoMain: (commit: string): string => moveMain(state, { parents: [refSha(state, MAIN), commit], files: filesAt(state, commit), patch: "" }),
    cherryPickIntoMain: (commit: string): string => moveMain(state, { parents: [refSha(state, MAIN)], files: filesAt(state, commit), patch: present(state.commits.get(commit), "the commit to cherry-pick").patch }),
    setMain: (commit: string): void => { state.refs.set(MAIN, commit); },
    forgetMain: (): void => { state.refs.delete(MAIN); },
    deleteRef: (ref: string): void => deleteRef(state, ref),
  };
}

/** As git: a tree of `state` left on a branch whose `ref` is gone has an unborn HEAD, so every file it holds reads as newly added. */
function deleteRef(state: MemoryState, ref: string): void {
  const files = Object.entries(filesAt(state, state.refs.get(ref)));
  for (const tree of state.trees.values()) {
    if (`refs/heads/${tree.branch}` !== ref) continue;
    for (const [file, content] of files) tree.changes.set(file, { content, untracked: false, intentToAdd: false });
  }
  state.refs.delete(ref);
}

function detach(state: MemoryState, tree: MemoryTree): void {
  state.trees.set(tree.path, { ...tree, branch: null, detachedAt: headOf(state, tree) ?? "" });
}

function commitTree(state: MemoryState, tree: MemoryTree): string {
  const head = present(headOf(state, tree), "the commit the tree is at");
  const changed = [...tree.changes].map(([file, { content }]): [string, string] => [file, content]);
  const made = commitIn(state, { parents: [head], files: { ...filesAt(state, head), ...Object.fromEntries(changed) }, patch: JSON.stringify(changed) });
  if (tree.branch === null) state.trees.set(tree.path, { ...tree, detachedAt: made });
  else state.refs.set(`refs/heads/${tree.branch}`, made);
  tree.changes.clear();
  touch(tree);
  return made;
}

function moveMain(state: MemoryState, commit: MemoryCommit): string {
  const made = commitIn(state, { ...commit, files: { ...filesAt(state, refSha(state, MAIN)), ...commit.files } });
  state.refs.set("refs/heads/main", made);
  state.refs.set(MAIN, made);
  return made;
}

/** What a test reads back from `state`: the commit a ref or a tree is at, a commit's first parent and files, and every salvage ref with its commit. */
function refReads(state: MemoryState) {
  return {
    sha: (refOrTree: string): string => {
      const tree = state.trees.get(refOrTree);
      return tree === undefined ? refSha(state, refOrTree) : present(headOf(state, tree), "the commit the tree is at");
    },
    parentOf: (commit: string): string => present(state.commits.get(commit), "the commit whose parent is asked").parents[0],
    fileAt: (commit: string, file: string): string | undefined => filesAt(state, commit)[file],
    salvageRefs: (): string[][] => [...state.refs].filter(([ref]) => ref.startsWith("refs/salvage/")),
  };
}

/** `git`, with the methods named in `failing` giving their failed answer. */
function failable(git: WorktreeGit, failing: Map<keyof WorktreeGit, Error>): WorktreeGit {
  return Object.fromEntries(Object.entries(git).map(([name, ask]) => [name, (...arguments_: unknown[]) => {
    const method = name as keyof WorktreeGit;
    const error = failing.get(method);
    if (error === undefined) return (ask as UntypedCall)(...arguments_);
    if (Object.hasOwn(FAILED_ANSWERS, method)) return FAILED_ANSWERS[method];
    throw error;
  }])) as unknown as WorktreeGit;
}
