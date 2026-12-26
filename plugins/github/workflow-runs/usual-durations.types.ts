/** A job of a run, as far as its duration is read from it. */
export type Job = Readonly<{ name?: unknown; conclusion?: unknown; started_at?: unknown; completed_at?: unknown }>;

/** A read of the Actions API of one repository: the answer to a path under `repos/<owner>/<name>/actions/`. */
export type ActionsRead = (path: string) => Promise<any>;

/** The run and job whose usual durations are read. */
export type JobAddress = Readonly<{ runId: number; jobId: number }>;
