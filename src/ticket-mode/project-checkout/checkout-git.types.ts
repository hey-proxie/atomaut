import type { Git } from "../worktree-ready/index.types.ts";

/** The git and the checkout one case of the git reads runs against, with what `onBranch` does to put it on a branch and where a plain folder is. */
export type World = { git: Git; checkout: string; onBranch: () => void; nowhere: string };

/** Makes a {@link World} for one run of the cases. */
export type WorldMaker = () => World;
