/** An escalated episode: the holder, when it began, how long it has stood, and the rows it shelves and holds. */
export type Incident = { holder: string; since: number; minutes: number; rows: number[]; heldRows: number[]; heldIn?: string | null };

/** A holder's pull request among the shelvings: its name, and its `reviewDecision` (`null` when none is recorded). */
export type PullRequestState = { pr: string; review: string | null };

/** A deadlock row comment's input: the session woken once, how long the cycle stood, and when it was first read. */
export type DeadlockRowInput = { woke: string | null; minutes: number; since: number };

/** A deadlock escalation's outcome: the session woken once, and how long the cycle stood. */
export type DeadlockOutcome = { woke: string | null; minutes: number };
