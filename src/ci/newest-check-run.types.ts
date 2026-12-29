/** One check run as a rollup or a REST read names it: its name, conclusion and times, and the run's URL when it was selected. */
export type CheckRunEntry = { name?: string; conclusion?: string; completedAt?: string; startedAt?: string; };
/** The times and run URL a check run is judged by. */
export type RunStamp = { completedAt?: string; startedAt?: string; detailsUrl?: string; };
/** One check run as the newest-run readers take it. */
export type CheckRunRead = RunStamp & { name?: string; conclusion?: string; };
/** The check runs of one head as the newest-run readers take them. */
export type CheckRollup = CheckRunRead[] | null;
/** The run a check name resolves to: its conclusion, times and URL, as the newest-run reader returns it. */
export type NewestRun = RunStamp & { conclusion?: string; };
/** The times a check run is stamped with, for the ordering of runs that have no run id to compare. */
export type StampedTimes = Pick<RunStamp, "completedAt" | "startedAt">;
/** A check run with its name present, as the newest-per-name reader returns it. */
export type NamedCheckRun = CheckRunEntry & { name: string };
/** A run the newest of each name is picked among: its name, when it has one, and the times and URL it is ordered by. */
export type NameableRun = RunStamp & { name?: string };
/** A run of the type `T` with its name present. */
export type Named<T extends NameableRun> = T & { name: string };
/** One check run as a cancelled-run filter reads it: its name and its conclusion or state. */
export type CancellableCheck = { name?: string; conclusion?: unknown; state?: unknown; };
/** One entry of a pull request's `statusCheckRollup` as a judge of its checks reads it: a check run by its `name`, a commit status by its `context` and `state`. */
export type RollupEntry = RunStamp & { name?: string; context?: string; conclusion?: unknown; status?: unknown; state?: unknown };

/** The address of a run, or null for an entry that has none: what the workflow run it belongs to is read from. */
export type RunAddress = Readonly<{ detailsUrl: string | null }>;
