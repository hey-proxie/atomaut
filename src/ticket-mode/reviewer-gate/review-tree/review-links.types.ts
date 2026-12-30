import type { LinkFs } from "../index.types.ts";

/** The tree and clone a review's links are made for, with the filesystem they go through when it is not the real one. */
export type LinkReviewRequest = { path: string; repoRoot: string; fs?: LinkFs; };

/** A tree, its clone and the `node_modules` the links go into. */
export type TreeRootLinks = { path: string; repoRoot: string; modules: string; };
