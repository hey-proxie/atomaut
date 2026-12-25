/** What the fake GitHub answers for the repository, its releases and its failed runs. */
export type Answers = Readonly<{ repository?: boolean; releases?: boolean; failedRuns?: number }>;

/** How a host's watch is set up: fleet files only when `fleetAgeMs` says how old they are. */
export type WatchOptions = { fleetAgeMs?: number };
