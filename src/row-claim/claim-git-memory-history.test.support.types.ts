import type { Files } from "./claim-git-memory-index.test.support.types.ts";
import type { Commit, Identity, Merging, State } from "./claim-git-memory-state.test.support.types.ts";

/** Reads one field of a commit for the `log` format. */
export type FieldReader = (commit: Commit) => string;

/** A command of the in-memory git: `commandArguments` asked in `folder`. */
export type Command = (state: State, folder: string, commandArguments: string[]) => string;

/** What a commit is checked against before it is made: its folder, the files it takes, and whether it may be empty. */
export type CommittableCheck = { folder: string; files: Files; empty: boolean };

/** A merge of two lines that each moved: the commit merged in, who makes the merge, and its message. */
export type ThreeWayMerge = { theirs: string; by: Identity; message: string };

/** A merge that stopped on its conflict: the files it leaves, and the merge it stopped in. */
export type StoppedMerge = { files: Files; merging: Merging };

/** The files a merge leaves, and the paths it could not settle. */
export type MergedFiles = { files: Files; unmerged: string[] };

/** A file at the merge's base and on each of its two sides. */
export type Sides = { was?: string; mine?: string; other?: string };

/** The branch a push goes to on `origin`, and whether accepting it would leave commits of that branch behind. */
export type AcceptedPush = { name: string; lost: boolean };
