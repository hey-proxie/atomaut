/** The fields of a pull request read for its review state: its head, author, reviews and checks. */
export type ReviewStatePull = { headRefOid: string; author: unknown; statusCheckRollup: Record<string, unknown>[]; reviews: unknown[] };

/** When a check run was started and finished, by its run id. */
export type CheckRunTiming = { runId: number; finished: number };
