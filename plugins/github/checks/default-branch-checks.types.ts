import type { Contexts } from "../pulls/rollup-pages.types.ts";

/** Runs `gh` with its arguments and returns the text it printed. */
export type GhRunner = (arguments_: string[]) => string;

/** A repository named by its owner and its name. */
export type NamedRepository = { owner: string; name: string };

/** The head of a default branch as its first read answers it: the branch, the commit and the first page of its checks. */
export type BranchHead = Readonly<{ branch: string; head: string; contexts: Contexts }>;
