import type { Git } from "../worktree-ready/index.types.ts";

/** One row of `git diff --name-status -M`: the status letter, the path, and for a rename or copy the new path. */
export type DiffRow = Readonly<{ status: string; path: string; to?: string }>;

/** The commit that last removed a path from the default branch: its id, time and subject. */
export type Removal = Readonly<{ commit: string; at: string; subject: string }>;

/** One commit of the default branch's own line, with the files it changed beyond its first parent that git was asked to list. */
export type LoggedCommit = Removal & Readonly<{ rows: readonly DiffRow[] }>;

/** A move found in a clone, in the paths of its repository: what a path is now (null when git reports no new name), the pull request and commit that moved it, and the files the pull request added. */
export type Found = Readonly<{ to: string | null; pull: number; commit: string; at: string; added: readonly string[] }>;

/** What was searched of one path: the time the search reached back to, and the last removal it found, or null. */
export type Searched = Readonly<{ since: number; removal: Removal | null }>;

/** What a `log` of one commit of a clone needs: its git, folder and that commit. */
export type AtCommit = Pick<Clone, "git" | "folder" | "head">;

/** A path and the time from which its removal matters. */
export type Dated = readonly [path: string, since: number];

/** What was searched of a path: the path, the time the search reached back to, and its last removal, or null. */
export type Removed = readonly [path: string, since: number, removal: Removal | null];

/** One search for removals: the paths, the time before which none is looked for, and the options that cut the log short. */
export type Search = Readonly<{ since: number; paths: readonly string[]; limit?: readonly string[] }>;

/** What a repository's reads keep of one commit of its default branch (`head`): which asked paths are on it, and what was searched of each. */
export type History = { head: string; there: Map<string, boolean>; removals: Map<string, Searched> };

/** A clone as one read asks it: its git, folder and the commit its default branch is at, and what earlier reads kept, the pull requests' file lists by commit. `asked` collects the paths this read asked about. */
export type Clone = Readonly<{ git: Git; folder: string; head: string; history: History; diffs: Map<string, readonly DiffRow[]>; asked: Set<string> }>;
