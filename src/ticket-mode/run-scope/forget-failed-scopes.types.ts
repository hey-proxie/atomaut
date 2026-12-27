import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/** How a scope that ended failed did, as the user manager says it. */
export type Failure = Readonly<{ result: string; peakBytes: number; capBytes: number }>;

/** A scope that ended failed. */
export type FailedScope = Failure & Readonly<{ name: string }>;

/** The units this board has a run folder for, and how it says a line once for a subject. */
export type Forgetting = Readonly<{ units: ReadonlySet<string>; say: (subject: string, line: string) => void }>;

/** A failed scope that was stopped at its cap, with the unit, time and `budget run` pid its name holds. */
export type Stopped = Readonly<{ scope: FailedScope; unit: string; time: number; pid: number }>;

/** What a scope is cleared with: what {@link Forgetting} says, and the user manager's `reset-failed`. */
export type Clearing = Forgetting & Readonly<{ resetFailed: (unit: string) => Promise<void> }>;

/** A change of the board's queue. */
export type QueueChange = (queue: Queue) => Queue;

/** One pass over the failed scopes: what they are, and what they are forgotten with. */
export type Sweep = Forgetting & Readonly<{ failed: readonly FailedScope[] }>;
