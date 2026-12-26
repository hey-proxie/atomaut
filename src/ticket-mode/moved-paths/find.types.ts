import type { Git } from "../worktree-ready/index.types.ts";

/** One row of `git diff --name-status -M`: the status letter, the path, and for a rename or copy the new path. */
export type DiffRow = Readonly<{ status: string; path: string; to?: string }>;

/** The commit that last removed a path from the default branch: its id, time and subject. */
export type Removal = Readonly<{ commit: string; at: string; subject: string }>;

/** A move found in a clone, in the paths of its repository: what a path is now (null when git reports no new name), the pull request and commit that moved it, and the files the pull request added. */
export type Found = Readonly<{ to: string | null; pull: number; commit: string; at: string; added: readonly string[] }>;

/** A clone as one read asks it: its git, folder and default branch ref, and the pull requests' file lists read so far, by commit. */
export type Clone = Readonly<{ git: Git; folder: string; ref: string; diffs: Map<string, readonly DiffRow[]> }>;
