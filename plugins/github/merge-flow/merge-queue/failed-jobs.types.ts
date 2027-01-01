/** The run whose jobs are read: its id names them, and `marked` holds the cut jobs its annotations say it was ended for. */
export type JobsRun = { id: number; marked?: ReadonlySet<unknown> };

/** One step of a job as GitHub's answer gives it: the board names the first step that failed. */
export type JobStep = { name?: unknown; conclusion?: unknown; number?: unknown };
