/** One check run as a rollup or a REST read names it: its name, conclusion and times, and the run's URL when it was selected. */
export type CheckRunEntry = { name?: string; conclusion?: string; completedAt?: string; startedAt?: string; };
/** One check run as the newest-run readers take it: a conclusion that may be null, and times that may be null. */
export type CheckRunRead = { name?: string; conclusion?: string | null; completedAt?: string | null; startedAt?: string | null; detailsUrl?: string | null; };
/** The times and run URL a check run is judged by. */
export type RunStamp = { completedAt?: string | null; startedAt?: string | null; detailsUrl?: string | null; };
/** The run a check name resolves to: its conclusion, times and URL, as the newest-run reader returns it. */
export type NewestRun = { conclusion?: string | null; completedAt?: string | null; startedAt?: string | null; detailsUrl?: string | null; };
/** The times a check run is stamped with, for the ordering of runs that have no run id to compare. */
export type StampedTimes = { completedAt?: string | null; startedAt?: string | null; };
/** A check run with its name present, as the newest-per-name reader returns it. */
export type NamedCheckRun = CheckRunEntry & { name: string };
/** One check run as a cancelled-run filter reads it: its name and its conclusion or state. */
export type CancellableCheck = { name?: string; conclusion?: string; state?: string; };
