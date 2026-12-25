import type { Git } from "./index.types.ts";

/** A worktree made or reused: its repository, folder and base branch, the commit a stacked one was branched at, and how a reattached branch stands against its base. */
export type Prepared = Readonly<{ repo: string; path: string; base: string; sha?: string; reattached?: number; behind?: number; pinned?: string }>;

/** The worktree of one ticket's repository: the clone it is made from, its folder, the ticket's branch, and the stacked branch it is made from, when the ticket is stacked. */
export type WorktreeSpec = { repo: string; clone: string; path: string; branch: string; from?: string };

/** A worktree attached to a branch the clone already has, whose commits are counted against `base`. */
export type ReattachSpec = { repo: string; clone: string; path: string; branch: string; base: string };

/** An earlier step's worktree, moved to a new branch made from `from`, the branch it is on now. */
export type AdvanceSpec = { repo: string; clone: string; path: string; branch: string; from: string };

/** A worktree a clone has registered: its folder, the commit it is on, and the branch, or none when its HEAD is detached. */
export type Registered = Readonly<{ path: string; head: string; branch: string | undefined }>;

/** The parts of an exclude a test may replace: the `git` that asks whether a path is ignored, and the function that adds the line. */
export type ExcludeOptions = { git: Git; append?: (path: string, line: string) => void };
