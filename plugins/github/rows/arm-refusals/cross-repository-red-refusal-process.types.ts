/** The fields a sweep is driven with: the comment the pull request already carries (none when left out). */
export type SweepDriveOptions = { existingComment?: string };

/** The fields one sweep is run with: the pull request's body, and the comment it already carries. */
export type SweepRunOptions = { body: string; existingComment: string };
