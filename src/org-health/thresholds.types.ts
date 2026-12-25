/** What could merge now: the green, unheld PRs and the claimable Ready rows, each a count. */
export type NoMergeWork = { greenPrs: number; claimableRows: number; };

/** The inputs of the no-merge reading: the time, when the last merge landed and where, and what could merge now (`null` when not read). */
export type NoMergeInput = { now: number; lastMergedAt: number | null; lastMergedIn?: string | null; work: NoMergeWork | null; };
