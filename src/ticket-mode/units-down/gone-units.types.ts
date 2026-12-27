import type { UnitsDownSeams } from "./own-host.types.ts";

/** A unit that is gone, and when the journal says it last failed, in the journal's microseconds. */
export type GoneUnit = Readonly<{ unit: string; failedAt: number }>;

/** What a board remembers between looks: when it last looked, what it last wrote, and whether it has said that a read failed. A restart forgets it. */
export type GoneMemory = { lookedAt?: number; written?: string; complained?: boolean };

/** One look: the machine, its journal of failures, what the board remembers and when the look started. */
export type GoneSweep = Readonly<{ seams: UnitsDownSeams; failures: (sinceMs: number) => Promise<string>; memory: GoneMemory; at: number }>;

/** What a `units gone:` line says: when its host was looked at, in ms, and the units. */
export type GoneSaid = Readonly<{ at: number; units: readonly string[] }>;

/** One failure the journal holds: the unit, and when, in the journal's microseconds. */
export type Failure = Readonly<{ unit: string; time: number }>;
