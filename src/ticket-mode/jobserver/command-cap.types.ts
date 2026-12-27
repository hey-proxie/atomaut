import type { NextAllowed } from "./index.types.ts";
/** The command `budget run` started: its name, its scope, and what it leased, which is null for an elastic one, whose lease may have changed. */
export type Capped = Readonly<{ name: string; scope: string; leasedBytes: number | null; isMemoryNamed?: boolean }>;

/** A scope's peak memory, and the cap it was held to. */
export type PeakAndCap = Readonly<{ peak: number; cap: number }>;

/** How a scope ended, as systemd says it: `result` such as `success`, `oom-kill` or `timeout`. */
export type ScopeEnd = Readonly<{ result: string; peakBytes: number; capBytes: number }>;

/** Told of a stop at a scope's cap; answers what the next run is allowed, or null when the board does not say. */
export type TellStopped = (figures: Readonly<{ peakBytes: number; capBytes: number }>) => Promise<NextAllowed | null>;
