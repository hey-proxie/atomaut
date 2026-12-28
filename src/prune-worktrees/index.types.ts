import type { MergeStatus, StatusEntry, WorktreeEntry } from "../lib/git/worktree-git.types.ts";
import type { TicketHold } from "../ticket-mode/worktree-ready/worktree-hold.types.ts";
import type { OpenPullHeads } from "../ticket-port/open-pull-heads.ts";
import type { claimRefusal, recordRemoval, rowsClosed } from "../worktree/worktree-removal.ts";
/** What a worktree is known to hold: its merge state, whether its tree is clean, and what it ignores. */
export type WorktreeAssessment = { path: string, branch: string | null, merge: "merged" | "not-merged" | "unknown", workingTreeClean: boolean | "unknown", contentMerged: boolean, recentlyActive: boolean | "unknown", ignorable: string[], };
/** `recovery` is the line a removed DIRTY tree prints (#4620) and `salvaged` the refs it was pinned under; `reason` is why a DIRTY one stayed. */
export type ReportedWorktree = { path: string, branch: string | null, cleared?: string[], recovery?: string, salvaged?: string[], reason?: string };
/** The report one prune run fills: what it removed, kept, refused and could not finish. */
export type PruneReport = { removed: ReportedWorktree[], records: (ReportedWorktree & { reason: string })[], held: (ReportedWorktree & { reason: string })[], dirty: ReportedWorktree[], cherryPicked: ReportedWorktree[], inconclusive: ReportedWorktree[], active: ReportedWorktree[], gone: ReportedWorktree[], goneKept: (ReportedWorktree & { reason: string })[], skippedPrimary: string | null, unexamined: number, };
/** A worktree whose work is not on main, with how much it changes and how far its branch is ahead. */
export type StrandedWorktree = { path: string, branch: string | null, files: number, insertions: number, deletions: number, onMain: boolean | "unknown", commitsAhead: number | "unknown", retiredSession: boolean };
/** What a DIRTY tree needs before removal: `salvage` is whether tracked edits must be pinned first; `ignorable` is `cleanliness`'s. */
export type Recovery = { head: string, branch: string | null, salvage: boolean, ignorable: string[], intentToAdd: string[] };
/** Whether a dirty tree can be recovered, is still active, or cannot be read. */
export type RecoveryVerdict = { into: "recoverable", recovery: Recovery } | { into: "dirty", reason: string } | { into: "active" } | { into: "inconclusive" };
/** `read: false` carries the reason; a failed listing is never an empty list, because "could not read" is not "nobody has a PR open". */
export type OpenPulls = OpenPullHeads;
/** The context one prune run is made in: the git reader, the clock, the report and the seams. */
export type PruneContext = { git: WorktreeGit, now: number, dryRun: boolean, primaryPath: string | null, mainLine: Set<string> | null, report: PruneReport, hash?: (file: string) => string, rowsClosed: typeof rowsClosed, pause: () => void, remove: (path: string, dependencies: { git: WorktreeGit }) => void, claim?: typeof claimRefusal, record?: typeof recordRemoval, removeByRef: boolean, openPulls: OpenPulls | null, ticketHold: TicketHold, };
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
  ignoredState: (authority: string, path: string) => boolean | "unknown";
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
  branchState: (tree: string) => boolean | "unknown";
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
/**
 * The questions and acts the prune needs of git, named for what is asked. Answers are parsed facts, never git's text.
 * A read that could not be made has an answer of its own (`"unknown"`, or `null` for the main line), never an empty one: "could not ask" is not "no".
 * `worktree-git-cli.ts` asks git, `worktree-git-memory.ts` stands in for it in tests, and `worktree-git-contract-fixture.ts` holds both to the same answers.
 */
export type WorktreeGit = RepositoryReads & TreeReads & TreeActs;
/** A commit in the memory repository: its parents, the files it holds and its patch. */
export type MemoryCommit = { parents: string[]; files: Record<string, string>; patch: string; };
/** An uncommitted change in a memory tree: its content, whether it is untracked, intent-to-add or staged. */
export type MemoryChange = { content: string; untracked: boolean; intentToAdd: boolean; staged?: boolean; };
/** A worktree in the memory repository: its path, branch, detached commit, git directory and changes. */
export type MemoryTree = { path: string; branch: string | null; detachedAt: string; gitDir: string; changes: Map<string, MemoryChange>; locked?: string; };
/** The whole memory repository: its commits, refs, trees and ignore rules. */
export type MemoryState = { root: string; commits: Map<string, MemoryCommit>; refs: Map<string, string>; trees: Map<string, MemoryTree>; ignored: Set<string>; };
/** The git reader and the clock a tree's work is pinned with. */
export type PinContext = { git: WorktreeGit; now: number; };
/** An error that may carry the stderr git printed. */
export type ErrorWithStderr = { stderr?: unknown };

