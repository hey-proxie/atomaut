/** The options of a fixture entry: how many hours old it reads, and how many children a directory holds. */
export type FixtureOptions = { hoursOld?: number; files?: number };

/** The options of a leftover entry: how many hours old it reads, and how many children a directory holds, or null for a file. */
export type LeftoverOptions = { hoursOld?: number; files?: number | null };
