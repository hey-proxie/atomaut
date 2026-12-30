/** The shapes of what watches the copies of a break check. */
import type { Every, Held } from "../host-share/held-cores.types.ts";
import type { Say } from "../index.types.ts";
import type { CopyUse } from "./copy-use.ts";
import type { Ending } from "./copy-use.types.ts";

/** What the copies are watched with: what they `use`, the cores `held`, the memory booked for each core, and the timer of the looks, every `everyMs`. */
export type WatchSetup = Readonly<{ use: CopyUse; held: Held; say: Say; bookedBytesPerCore: number; everyMs: number; every: Every }>;

/** Ends the looks. */
export type Leave = () => void;

/** Whether a run stopped by its time limit ran on a host too busy for that limit. */
export type Crowding = Readonly<{ isCrowded: boolean }>;

/** Told when a run's scope starts, with the test `files` it runs, and when it has ended. */
export type ScopeWatch = Readonly<{
  started: (scope: string, files: readonly string[]) => void;
  ended: (scope: string, ending: Ending) => Crowding;
}>;

/** How long the runs of the test `files` had gone on by their last look, and how much of that they waited. */
export type RunWait = Readonly<{ files: readonly string[]; waitedMs: number; overMs: number }>;
