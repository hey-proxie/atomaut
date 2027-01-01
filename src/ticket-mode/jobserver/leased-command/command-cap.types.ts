import type { NextAllowed } from "../index.types.ts";
/** The command `budget run` started: its name, its scope, and what it leased, which is null for an elastic one, whose lease may have changed. `isLimitBooked` says its cap is that, with no headroom, or, when it booked less (`bookedBytes`), all it was told it may use. `oomRise` is how far the `oom` count of its parent slice rose while it ran, left out when that could not be read. */
export type Capped = Readonly<{ name: string; scope: string; leasedBytes: number | null; isMemoryNamed?: boolean; isLimitBooked?: true; bookedBytes?: number; oomRise?: number }>;

/** A scope's peak memory, and the cap it was held to. */
export type PeakAndCap = Readonly<{ peak: number; cap: number }>;

/** How a scope ended, as systemd says it: `result` such as `success`, `oom-kill` or `timeout`. */
export type ScopeEnd = Readonly<{ result: string; peakBytes: number; capBytes: number }>;

/** Told of a stop at a scope's cap; answers what the next run is allowed, or null when the board does not say. */
export type TellStopped = (figures: Readonly<{ peakBytes: number; capBytes: number }>) => Promise<NextAllowed | null>;

/** One stop the host test recorded: how long its first read was held back, its exit code, the last line said and what systemd answered at each read. */
export type RecordedStop = Readonly<{ holdBackMs: number; code: number; said: string; reads: string[] }>;

/** Which of a stop's reads a tally counts. */
export type ReadChooser = (reads: readonly string[]) => string | undefined;

/** Whether `systemd-run` starts a scope here with these properties and flags. */
export type CanScope = (properties: readonly string[]) => Promise<boolean>;
