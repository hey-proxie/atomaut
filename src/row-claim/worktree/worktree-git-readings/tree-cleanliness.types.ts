import type { defaultRun } from "../../claim-runners-and-vocabulary.ts";

/** Whether a worktree is clean: clean, or dirty with the files that make it so. */
export type WorktreeStatus = { clean: true; } | { clean: false; files: string[]; };

/** The optional command runner of a read. */
export type WorktreeRunOptions = { run?: typeof defaultRun; };

/** A tree and the branch it is judged on; the branch is optional, and the one checked out is read when none is given. */
export type TreeToJudge = { worktree: string; branch?: string; };

/** Whether a tree is provably losing nothing: clean, or unclean with the reason. */
export type Cleanliness = { clean: true; } | { clean: false; why: string; };

/** A reader of git's output in one worktree. */
export type GitReader = (...arguments_: string[]) => string;

/** The git reader and the runner an unpushed-commits check reads through. */
export type UnpushedReads = { git: GitReader; run: typeof defaultRun; };
