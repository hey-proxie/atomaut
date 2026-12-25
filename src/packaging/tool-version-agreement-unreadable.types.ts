/** A last CI run's reading when it names a version, and whether that version was the newest at the time of the run. */
export type ResolvedCiRun = { version: string; resolvesNewest?: boolean };

/** A last CI run's reading when it names its runner and a version, which may be none. */
export type RunnerVersionReading = { runner: string; version: string | null; resolvesNewest?: boolean };

/** A last CI run's reading when it names its runner and a version, or the reason it could not be read. */
export type RunnerReading = { runner: string; version: string | null; resolvesNewest?: boolean; unreadable?: string };

/** A reading that could not be taken, with the reason it could not. */
export type UnreadableReading = { unreadable?: string };
