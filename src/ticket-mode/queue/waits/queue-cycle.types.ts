import type { Entry } from "../queue-entries-and-outcomes.ts";

/** One blocker relation of a cycle: `from` is blocked by `to`. */
export type CycleEdge = Readonly<{ from: string; to: string }>;

/**
 * Set on the run that is the planner's round for a wait cycle (A11-497): the cycle's id, the board's sentence for it, its blocker relations, which are the only ones the planner may break, and the queued run the round replaced (`before`), which goes back on
 * the queue as it was once the planner has decided. Dropped when the round is decided.
 */
export type CycleRound = Readonly<{ id: string; sentence: string; edges: readonly CycleEdge[]; before: Omit<Entry, "cycleRound"> }>;

/** A blocker the board no longer waits on (A11-497): the planner broke the wait cycle it was part of here, for `reason`, at `since`. The tracker still lists it. `by` is "decision" (HEY-248) when a person's decision ended the wait the board recorded as it stopped the run, and "deadline" (HEY-557) when the wait's deadline passed and the board could not remove its relation. */
export type BrokenBlocker = Readonly<{ key: string; reason: string; since: number; by?: "decision" | "step" | "deadline" | "pullRequest" }>;

/** What the planner decided about a wait cycle (A11-497): the run `from` no longer waits on its blocker `blocker`, for `reason`. */
export type CycleDecision = Readonly<{ from: string; blocker: string; reason: string }>;

/** A cycle round the board starts: its id, sentence and edges, and when it started. */
export type CycleRoundStart = Pick<CycleRound, "id" | "sentence" | "edges"> & { now: number };

/** A cycle decision, and when it was made. */
export type CycleDecisionAt = { decision: CycleDecision; now: number };
