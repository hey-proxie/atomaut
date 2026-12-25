/**
 * Types of `release-repository-memory.ts`: a commit, a repository and the repositories of a world, the call git makes, and the folder and ref a worktree is added with.
 */

/** A commit of the stand-in: its id, its date, and the text of each file it holds. */
export type Commit = Readonly<{ sha: string; date: string; files: Readonly<Record<string, string>> }>;

/** One repository: a remote, a bare mirror of one, or a checkout of one. */
export type Repository = { tags: Map<string, Commit>; main: Commit | null; head: Commit | null; origin: string | null; trees: Map<string, Commit>; dir: string };

/** The repositories of one world, by their folder. */
export type Repositories = Map<string, Repository>;

/** What a call is answered from: the repositories, the one asked about, and git's arguments. */
export type Call = Readonly<{ all: Repositories; repository: Repository; commandArguments: string[] }>;

/** The folder and the ref of `git worktree add --detach <dir> <ref>`. */
export type WorktreeAdd = { dir: string; ref: string };
