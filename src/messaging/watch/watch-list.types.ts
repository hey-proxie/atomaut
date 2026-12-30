/** The status and conclusion GitHub gives a run, as a test reads them. */
export type RunStatus = { status: string; conclusion: string | null; };

/** The settings of a test ledger: whether it holds the chairman's accepted message. */
export type LedgerOptions = { holdsMessage?: boolean; };

/** A placeholder that could not be read, with the reason it could not. */
export type PlaceholderFailure = { placeholder: string; reason: string; };

/** The values read for the placeholders, and the ones that failed. */
export type PlaceholderReading = { values: Map<string, string>; failures: PlaceholderFailure[]; };

/** The checkout root and home a command is run in, for a test. */
export type CliPlace = { home: string; root: string; };

/** The settings a command test runs with: messaging on or off, the environment, and the states the readers answer with. */
export type RunOptions = { messaging?: boolean; env?: Record<string, string | undefined>; states?: Record<string, string>; };
