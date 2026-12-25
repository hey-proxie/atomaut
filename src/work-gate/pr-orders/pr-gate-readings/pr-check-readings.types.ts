/** Reads the required check names, or `null` when they were not read. */
export type RequiredChecksRead = () => string[] | null;

/** A running check that has run too long: its name, when it started, how long it has run, and its details link. */
export type HungCheck = { name: string; startedAt: string; runningMinutes: number; detailsUrl: string | null; };

/** A pull request as far as its status check rollup goes. */
export type RollupPull = { statusCheckRollup?: unknown; };

/** A check run's status and conclusion, as GitHub reports them. */
export type RunStatus = { status?: string; conclusion?: string; };
