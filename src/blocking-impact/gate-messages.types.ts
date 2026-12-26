/** An escalated episode: the holder, when it began, how long it has stood, and the rows it shelves and holds. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the episode is read back from the state file, where a holding in the home tracker leaves heldIn out and a holding spread over several trackers writes it as null (holdingAfter in blocking-impact.ts)
export type Incident = { holder: string; since: number; minutes: number; rows: number[]; heldRows: number[]; heldIn?: string | null };

/** A holder's pull request among the shelvings: its name, and its `reviewDecision` (`null` when none is recorded). */
export type PullRequestState = { pr: string; review: string | null };

/** A deadlock row comment's input: the session woken once, how long the cycle stood, and when it was first read. */
export type DeadlockRowInput = { woke: string | null; minutes: number; since: number };

/** A deadlock escalation's outcome: the session woken once, and how long the cycle stood. */
export type DeadlockOutcome = { woke: string | null; minutes: number };
