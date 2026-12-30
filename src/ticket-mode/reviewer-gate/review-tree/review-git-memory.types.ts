import type { MemoryRepository } from "../../../lib/git/memory-repository.test.support.ts";
import type { GitAsync } from "../reviewer-start-async.types.ts";

/** What a case asks of a world: the clone's git, the commits of the origin by name, and the origin's `main` moved back to its first commit. */
export type GitWorld = { git: GitAsync; inClone: (arguments_: string[]) => Promise<string>; root: string; commits: { base: string; main: string; merged: string; renamed: string }; rewindMain: () => void };

/** What a case saw in its world, and what it must have seen there. */
export type CaseOutcome = { seen: unknown; expected: unknown };

/** One case run in a world: its title and what it does and checks there. */
export type GitWorldCase = [string, (world: GitWorld) => Promise<CaseOutcome>];

/** One way of making a world: its name and the function that makes it. */
export type GitWorldMaker = [string, () => GitWorld];

/** The two repositories and the trees of the clone, each by its path with the commit it is at. */
export type MemoryWorld = { origin: MemoryRepository; clone: MemoryRepository; trees: Map<string, string> };

/** One git call: the folder it is run in (`-C`), and what follows. */
export type GitCall = { at: string; args: readonly string[] };

/** A command the stand-in git answers: the words it starts with, and the answer for the rest. */
export type StandInCommand = [readonly string[], (world: MemoryWorld, rest: readonly string[], at: string) => string];

/** The options of the stand-in fetch: whether it records the tracking branch. */
export type FetchOptions = { tracking: boolean };
