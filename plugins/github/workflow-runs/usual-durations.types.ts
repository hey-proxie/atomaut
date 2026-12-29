/** A job of a run, as far as its duration is read from it. */
export type Job = Readonly<{ name?: unknown; conclusion?: unknown; started_at?: unknown; completed_at?: unknown }>;

/** A read of the Actions API of one repository: the answer to a path under `repos/<owner>/<name>/actions/`. */
export type ActionsRead = <Answer>(path: string) => Promise<Answer>;

/** The run and job whose past durations are read. */
export type JobAddress = Readonly<{ runId: number; jobId: number }>;

/** A successful run as the list of a workflow's runs gives it, as far as its length is read from it. */
export type ListedRun = Readonly<{ id?: unknown; created_at?: unknown; updated_at?: unknown }>;

/** A listed run with how long it took as a whole, in milliseconds. */
export type TimedRun = Readonly<{ id: unknown; ms: number }>;

/** The job the durations are read for, as far as it is named. */
export type NamedJob = Readonly<{ name?: unknown }>;

/** A run as far as it names its workflow. */
export type RunOfWorkflow = Readonly<{ workflow_id?: unknown }>;

/** A list of a workflow's runs. */
export type RunsListing = Readonly<{ workflow_runs: readonly ListedRun[] }>;

/** A list of a run's jobs. */
export type JobsListing = Readonly<{ jobs: readonly Job[] }>;
