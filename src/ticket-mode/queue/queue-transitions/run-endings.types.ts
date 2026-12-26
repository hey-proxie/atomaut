// @ts-check
import type { Entry, Outcome, Queue } from "../queue-entries-and-outcomes.ts";

/** What the pool learned of a run as it ended: the tokens it spent, the Claude session it ran in, and its outcome record with this round added. */
export type RunRecord = Readonly<{ tokens?: Entry["tokens"]; session?: string; outcomeRun?: Entry["outcomeRun"] }>;

/** The workspace and pane a run's agent was in, each when it was in one. */
export type RunTerminal = Readonly<{ workspace?: string; pane?: string }>;

/** The terminal a run's agent was in, kept after its run ended, when it had both a workspace and a pane. */
export type LastTerminalPart = Readonly<{ lastTerminal?: { workspace: string; pane: string } }>;

/** How a run ended: its outcome, the time, and what the pool learned of it when it has anything. */
export type FinishGiven = Readonly<{ outcome: Outcome; now: number; record?: RunRecord }>;

/** A run that ended with what the pool learned of it, which is required here. */
export type EndedGiven = Readonly<{ entry: Entry; outcome: Outcome; now: number; record: RunRecord }>;

/** A run's end as it is logged: the queue before it and after it, the run's key, its outcome and the time. */
export type LoggedEndGiven = Readonly<{ before: Queue; finished: Queue; key: string; outcome: Outcome; now: number }>;
