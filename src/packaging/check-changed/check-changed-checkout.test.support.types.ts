import type { PlanGit } from "../../../scripts/check-changed/plan-git.ts";

/** A tree of files: each path, relative to the tree's root, with its text. */
export type Tree = Record<string, string>;

/** A checkout: the directory it is written in and the git that answers for it. */
export type Checkout = { root: string; git: PlanGit };
