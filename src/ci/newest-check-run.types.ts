/** One check run as a rollup or a REST read names it: its name, conclusion and times, and the run's URL when it was selected. */
export type CheckRunEntry = { name?: string; conclusion?: string; completedAt?: string; startedAt?: string; };
/** The times and run URL a check run is judged by. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- plugins/github/pulls/pull-record.ts checkOf and statusCheckOf give null (textOrNull) through src/plugins/policy.ts, and a StatusContext node as GraphQL names it (read by pull-check-reading.ts) has no completedAt or detailsUrl
export type RunStamp = { completedAt?: string | null; startedAt?: string | null; detailsUrl?: string | null; };
/** One check run as the newest-run readers take it. */
export type CheckRunRead = RunStamp & { name?: string; conclusion?: string; };
/** The check runs of one head as the newest-run readers take them. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- gh's JSON leaves a rollup it was not asked for out, and src/queue/queue-stalled.types.ts QueuedPr words none as null
export type CheckRollup = CheckRunRead[] | null | undefined;
/** The run a check name resolves to: its conclusion, times and URL, as the newest-run reader returns it. */
export type NewestRun = RunStamp & { conclusion?: string; };
/** The times a check run is stamped with, for the ordering of runs that have no run id to compare. */
export type StampedTimes = Pick<RunStamp, "completedAt" | "startedAt">;
/** A check run with its name present, as the newest-per-name reader returns it. */
export type NamedCheckRun = CheckRunEntry & { name: string };
/** One check run as a cancelled-run filter reads it: its name and its conclusion or state. */
export type CancellableCheck = { name?: string; conclusion?: string; state?: string; };
