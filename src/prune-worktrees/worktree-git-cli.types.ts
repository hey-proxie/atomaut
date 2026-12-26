import type { defaultRun } from "../lib/git/worktree-git.ts";
/** Runs one git command in a directory and returns what it printed. */
export type Run = typeof defaultRun;
/** The repository root, the tree's path and its head commit, for the commit its index holds. */
export type IndexCommitRequest = { repositoryRoot: string; path: string; head: string; };

/** A question with no arguments, answered with `T`. */
export type Ask<T> = () => T;
