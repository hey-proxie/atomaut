/** The command `budget run` started: its name, its scope, and what it leased, which is null for an elastic one, whose lease may have changed. */
export type Capped = Readonly<{ name: string; scope: string; leasedBytes: number | null }>;

/** A scope's peak memory, and the cap it was held to. */
export type PeakAndCap = Readonly<{ peak: number; cap: number }>;
