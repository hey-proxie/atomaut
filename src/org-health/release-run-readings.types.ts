/**
 * `published` is set only on a `workflow_dispatch` that concluded success: whether its `release / publish` job did too (see {@link isVerdict}). Absent on every other run.
 */
export type ReleaseRun = { id: number, event: string, status: string, conclusion: string | null, sha: string, createdAt: string, updatedAt: string, url: string, published?: boolean };

/** One job of a failed release run: its id when it was read, its name, and the steps that failed. */
export type FailedJob = { id?: number, name: string, steps: string[] };

/**
 * `jobs` and `pending` are read only when the newest verdict is a failure, and left out when that read was refused
 */
export type ReleaseRuns = { runs: ReleaseRun[], jobs?: FailedJob[], pending?: string[] };
