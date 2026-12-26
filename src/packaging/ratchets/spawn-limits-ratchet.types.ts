import type { SpawnList } from "../../test-host/test-spawn-limit.ts";
import type { ListChange } from "../moved-entries/moved-entries-fixture.types.ts";

/** How many programs each test file may start, by its path. */
export type Limits = Record<string, number>;

/** The `files` key of the list, as the list file holds it. */
export type LimitsFile = { files: Limits };

/** The list as its waiting test reads it: the limits, and the files that wait by asking again. */
export type WaitingList = { files: Limits; waits: string[] };

/** The list at a base, and the list now. */
export type BaseAndCurrent = { base: SpawnList; current: SpawnList };

/** The arguments of `grownSince`: the two lists, and what moved between them. */
export type GrownSinceArguments = Omit<ListChange, "earlier" | "current"> & BaseAndCurrent;

/** Says whether a file of the list is in the tree. */
export type FileCheck = (file: string) => boolean;

/** What a judgement of the list against its base found: the files that grew, and what the judgement was made against. */
export type GrowthJudgement = { grown: string[]; judged: string };
