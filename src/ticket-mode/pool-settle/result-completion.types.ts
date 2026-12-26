import type { Entry, Outcome } from "../queue/queue-entries-and-outcomes.ts";
import type { PoolContext } from "../pool/pool-context.ts";

/** The worker's `done` outcome, which the board completes a ticket on. */
export type DoneOutcome = Extract<Outcome, { kind: "done" }>;

/** A worker's `done` held while the board completes its ticket, with the run's place name it is held under. */
export type HeldDone = Readonly<{ outcome: DoneOutcome; name: string }>;

/** A write of a run's result to the tracker that failed: the error it threw, how the run's end words it, and the outcome that hands the run to a person. */
export type ResultWriteFailure = Readonly<{ err: unknown; reasonFor: (error: string) => string; handBack: (reason: string, item: "access" | undefined) => Outcome }>;

/** A failed result write of a run, with what its retries need: the pool it is on, the run, its place `name`, when it failed (`at`), how many times it has failed, and the first time it did. */
export type WriteAttempt = ResultWriteFailure & Readonly<{ context: PoolContext; entry: Entry; at: number; failures: number; firstAt: number; name: string }>;
