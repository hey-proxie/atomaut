/**
 * The questions and acts the prune needs of git, named for what is asked. Answers are parsed facts, never git's text.
 * A read that could not be made has an answer of its own (`"unknown"`, or `null` for the main line), never an empty one: "could not ask" is not "no".
 * `worktree-git-cli.ts` asks git, `worktree-git-memory.ts` stands in for it in tests, and `worktree-git-contract-fixture.ts` holds both to the same answers.
 */
import type { MergeStatus, StatusEntry, WorktreeEntry } from "../lib/worktree-git.types.ts";

export type { MergeStatus, StatusEntry, WorktreeEntry };

/** How many lines the uncommitted tracked changes add and take away. */
export type LineChanges = { insertions: number; deletions: number };

/** One ref, the commit it names, that commit's tree and its first parent. */
export type PinnedRef = { ref: string; commit: string; tree: string; parent: string };

/** One linked or primary worktree as git's own register holds it, whether or not its folder stands. */
export type Registration = {
  path: string;
  branch: string | null;
  /** The commit git last recorded for it. */
  head: string;
  /** Why it is locked (`""` when no reason was given), or `null` when it is not. */
  locked: string | null;
  /** Whether git's own prune would take it away now. */
  prunable: boolean;
};

/** What is asked of the repository as a whole. */
export type RepositoryReads = {
  /** Every worktree, the primary first. THROWS when they cannot be listed: with no list there is nothing to decide. */
  worktrees: () => WorktreeEntry[];
  /** Every registration, the primary first. THROWS when they cannot be listed. */
  registrations: () => Registration[];
  /** Whether `commit` is on `origin/main`. */
  commitMergeStatus: (commit: string) => MergeStatus;
  /** The commits on `origin/main`'s own first-parent line, or `null` when the walk could not be made. */
  mainLine: () => Set<string> | null;
  /** Whether `branch` is merged into `origin/main`. A branch that is gone reads merged: nothing on it can be lost. */
  branchMergeStatus: (branch: string) => MergeStatus;
  /** For each commit `branch` carries beyond `origin/main`, whether an equivalent patch is already there. */
  equivalentOnMain: (branch: string) => boolean[] | "unknown";
  /** How many commits `branch` has that `origin/main` does not. */
  commitsAhead: (branch: string) => number | "unknown";
  /** Whether the checkout at `authority` ignores `path`. */
  isIgnoredBy: (authority: string, path: string) => boolean | "unknown";
};

/** What is asked of one worktree. */
export type TreeReads = {
  /** Whether the commit checked out in `tree` is merged into `origin/main`. */
  headMergeStatus: (tree: string) => MergeStatus;
  /** Every uncommitted entry of `tree`. */
  statusOf: (tree: string) => StatusEntry[] | "unknown";
  /** How many tracked files of `tree` hold an uncommitted change. */
  changedFileCount: (tree: string) => number | "unknown";
  /** The lines those changes add and take away, staged and unstaged together. */
  lineChanges: (tree: string) => LineChanges | "unknown";
  /** The private git directory of `tree`, whose files move with git activity. */
  gitDirOf: (tree: string) => string | "unknown";
  /** Whether `tree` has a branch checked out; `false` is a detached HEAD. */
  hasBranch: (tree: string) => boolean | "unknown";
  /** The commit `tree` is at. */
  headSha: (tree: string) => string | "unknown";
};

/**
 * What the salvage of a dirty tree reads and writes, and the removal itself. Every one THROWS when git refuses or cannot answer, because the caller
 * reports git's own words; only `equalsCommit` answers `false` for both "differs" and "could not compare", which the caller refuses alike.
 */
export type TreeActs = {
  /** The commit `tree`'s HEAD resolves to. */
  commitOfHead: (tree: string) => string;
  /** The commit a ref or sha of the repository resolves to. */
  commitOfRef: (rev: string) => string;
  /** The tree object of a commit. */
  treeOf: (commit: string) => string;
  /** The refs of the repository matching `pattern`. */
  refsMatching: (pattern: string) => PinnedRef[];
  /** A commit holding `tree`'s tracked changes, moving nothing; `""` when there are none. */
  stashCreate: (tree: string) => string;
  /** A commit on `head` holding what the index of the registration at `path` stages, its folder standing or not; `""` when it stages nothing. */
  indexCommit: (path: string, head: string) => string;
  /** Creates `ref` at `commit`, refusing a name git does not allow and a ref that exists. */
  createRef: (ref: string, commit: string) => void;
  /** Whether `tree`'s tracked files still equal `commit`. */
  equalsCommit: (tree: string, commit: string) => boolean;
  /** Discards `tree`'s staged and unstaged changes to tracked files. */
  resetToHead: (tree: string) => void;
  /** Deletes these untracked paths of `tree`, ignored ones included. */
  cleanPaths: (tree: string, paths: string[]) => void;
  /** Removes the worktree at `path`, never forced: git refuses a tree holding changes. */
  removeTree: (path: string) => void;
  /** Takes away every unlocked registration git reads as prunable, whichever tree it is. */
  pruneRegistrations: () => void;
  /** Locks the registration of the worktree at `path`, so `pruneRegistrations` leaves it. */
  lockTree: (path: string, reason: string) => void;
  /** Takes the lock off the worktree at `path`. */
  unlockTree: (path: string) => void;
};

export type WorktreeGit = RepositoryReads & TreeReads & TreeActs;
