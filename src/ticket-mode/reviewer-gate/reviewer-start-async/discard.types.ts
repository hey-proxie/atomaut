import type { GitAsync } from "../reviewer-start-async.types.ts";

/** Runs one git command in a review tree and answers its output. */
export type InTree = (...arguments_: string[]) => Promise<string>;

/** A review tree that is about to be put at `head`: where it is, and how git and the journal are reached. */
export type DiscardRequest = { path: string; head: string; git: GitAsync; journal: (line: string) => void; isLinkedTree: (path: string) => Promise<boolean>; };
