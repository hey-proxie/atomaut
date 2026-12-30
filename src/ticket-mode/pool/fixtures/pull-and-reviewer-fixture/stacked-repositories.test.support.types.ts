/** The shapes of a stacked run's repositories. */

import type { Git } from "../../../worktree-ready/index.types.ts";

/** The parts of a commit a fixture writes: the file, what it holds after the commit, and the message. */
export type CommitGiven = { file: string; text: string; message: string };

/** Wraps the stand-in's `git`, to act as the pool asks it something. */
export type GitWrap = (git: Git) => Git;

/** Makes a copy of a repository in a folder of the given prefix: its root, its origin and its clone. */
export type CopiedRepository = (prefix: string) => { root: string; origin: string; clone: string };
