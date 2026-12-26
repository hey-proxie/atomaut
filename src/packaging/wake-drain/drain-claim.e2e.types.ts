/** What a `row-claim` run printed to standard output, and the status it exited with. */
export type ClaimOutcome = { stdout: string; status: unknown };

/** The `HOME` and `PATH` that a claim run is given in place of the real ones. */
export type EnvironmentOverride = { HOME: string; PATH: string };
