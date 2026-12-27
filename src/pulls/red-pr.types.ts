/** A pull request as the red reading reads its labels. */
export type LabelledPr = { labels?: any[]; };

/** A pull request as the red reading reads its labels and its checks. */
export type CheckedPr = { labels?: any[]; statusCheckRollup?: any[]; };

/** A pull request as the red reading reads its checks. */
export type RollupPr = { statusCheckRollup?: any[]; };

/** A check that failed: its name, and when it failed. */
export type RedCheck = { name: string; failedAt: number; };

/** Whether a hold stands on a pull request: the caller's test, given the pull request. */
export type HoldStands = (pr: any) => boolean;

/** The options of the broken-checks reading: the caller's test for a hold that stands. */
export type BrokenChecksOptions = { holdStands?: HoldStands; };
