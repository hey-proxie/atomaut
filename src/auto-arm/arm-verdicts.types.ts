/** The inputs of the armability check: the pull request's labels, and the reason its hold recorded, if any. */
export type ArmabilityInput = { labels: string[]; holdReason?: string | null; };

/** Whether a pull request may be armed, and the reason it says. */
export type Armability = { arm: boolean; reason: string; };

/** A pull request as read back from the API after an arm or a disarm: its auto-merge request, state and merged flag. */
export type PrReadBack = { autoMergeRequest?: unknown; state?: unknown; merged?: unknown; };

/** A pull request as read from the API, for the check of whether it has merged. */
export type MergedReadBack = { state?: unknown; merged?: unknown; };

/** Whether a disarm took, and the reason it says. */
export type DisarmVerdict = { disarmed: boolean; reason: string; };
