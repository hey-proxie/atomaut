/** One check run as a rollup or a REST read names it: its name, conclusion and times, and the run's URL when it was selected. */
export type CheckRunEntry = { name?: string; conclusion?: string; completedAt?: string; startedAt?: string; };
/** One check run as the newest-run readers take it: a conclusion that may be null, and times that may be null. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GitHub answers null for a check run not yet concluded, started or completed, while a StatusContext node of the same rollup has no such field (plugins/github/reviews/reviews.ts checkOf)
export type CheckRunRead = { name?: string; conclusion?: string | null; completedAt?: string | null; startedAt?: string | null; detailsUrl?: string | null; };
/** The times and run URL a check run is judged by. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GitHub answers null for a check run's unset time or URL, while a StatusContext node of the same rollup has no such field (plugins/github/reviews/reviews.ts checkOf)
export type RunStamp = { completedAt?: string | null; startedAt?: string | null; detailsUrl?: string | null; };
/** The run a check name resolves to: its conclusion, times and URL, as the newest-run reader returns it. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GitHub answers null for a check run's unset conclusion, time or URL, while a StatusContext node of the same rollup has no such field (plugins/github/reviews/reviews.ts checkOf)
export type NewestRun = { conclusion?: string | null; completedAt?: string | null; startedAt?: string | null; detailsUrl?: string | null; };
/** The times a check run is stamped with, for the ordering of runs that have no run id to compare. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GitHub answers null for a check run's unset time, while a StatusContext node of the same rollup has no such field (plugins/github/reviews/reviews.ts checkOf)
export type StampedTimes = { completedAt?: string | null; startedAt?: string | null; };
/** A check run with its name present, as the newest-per-name reader returns it. */
export type NamedCheckRun = CheckRunEntry & { name: string };
/** One check run as a cancelled-run filter reads it: its name and its conclusion or state. */
export type CancellableCheck = { name?: string; conclusion?: string; state?: string; };
