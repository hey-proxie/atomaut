/** The gone-since clock a holder's memory carries. */
export type GoneMemory = { goneSince?: number };

/** An order read by its cause. */
export type OrderCause = { cause: string };

/** A claimed tree, read by its worktree path. */
export type WorktreeOf = { worktree: string };
