/** A file's path, and nothing else. */
export type PathOption = { path: string };

/** The options of `readFleetRoster`: where the two files are, the clock, and how old a reading may be. */
export type FleetRosterOptions = { statePath: string; capturesPath: string; now: number; maxAgeMs?: number; };

/** Who `fleet-watch` saw answer and who it did not, by name, with the time the reading was taken. */
export type FleetRoster = { up: string[]; down: string[]; polledAt: number; };

/** The roster file `fleet-watch` stamps: every worker, with the time it was last seen. */
export type FleetCaptures = { workers: Record<string, unknown> };

/** One worker entry of the roster file, with the poll's clock when it last answered. */
export type CapturedWorker = { seenAt: number };

/** The roster file's write time, and where it is, for the errors. */
export type RosterSource = { wroteAt: number; capturesPath: string };

/** One worker of the roster, and whether it answered the last poll. */
export type RosterEntry = { name: string; answered: boolean };

/** What `fleet-watch` last wrote: the workers not ready and since when, and the time the file was written. */
export type FleetStateReading = { state: Record<string, number>; writtenAt: number; };
