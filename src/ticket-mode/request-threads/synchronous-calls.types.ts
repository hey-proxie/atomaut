import type { Node } from "typescript";

import type { PinGit } from "../../lib/git/pin-git.types.ts";

/** Each module's synchronous calls, by its path from the root. */
export type CallCounts = Readonly<Record<string, number>>;

/** The modules over their listed count, and the listed counts higher than a module needs, each as a line to print. */
export type CountJudgement = { over: string[]; unneeded: string[] };

/** The calls the base of a change makes, and the counts its baseline listed. */
export type BaseCounts = { found: CallCounts; listed: CallCounts };

/** Where the base is read from: the modules the walk starts at, and what names and reads the base. */
export type BaseOptions = { seeds: readonly string[]; environment?: NodeJS.ProcessEnv; git?: PinGit; renamed?: (repository: string, ref: string) => ReadonlyMap<string, string> };

/** Reads the base's counts, null when the base cannot be read. */
export type ReadBase = () => BaseCounts | null;

/** The base's tree to count: its repository and commit, the modules the walk starts at, and what reads the repository. */
export type TreeRequest = { repository: string; ref: string; seeds: readonly string[]; git: PinGit };

/** The calls a case's board module makes on `origin/main`, and the count its baseline lists for it. */
export type MainCounts = { made: number; listed: number };

/** What is done with one node of a module's syntax. */
export type NodeVisit = (node: Node) => void;

/** A module's text by its path from the root, null when there is none. */
export type ReadModule = (file: string) => string | null;

/** The other names each module gives synchronous functions, by its path from the root. */
export type ModuleAliases = ReadonlyMap<string, ReadonlySet<string>>;

/** The names the parts of the split modules `file` belongs to give synchronous functions. */
export type SharedAliases = (file: string) => ReadonlySet<string>;
