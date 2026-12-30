/** The run whose jobs are read: only its id is needed to name them. */
export type JobsRun = { id: number };

/** One step of a job as GitHub's answer gives it: the board names the first step that failed. */
export type JobStep = { name?: unknown; conclusion?: unknown; number?: unknown };
