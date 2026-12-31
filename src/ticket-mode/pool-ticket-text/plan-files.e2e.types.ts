import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** A board holding one run: its context, the run's plan folder and plan file, the run as it is now, and a change to it. */
export type Board = Readonly<{ context: PoolContext; paths: string; plan: string; held: () => Entry; change: (next: Readonly<Record<string, unknown>>) => void }>;

/** A call that is timed while the plan takes long to read: what the run holds, what is called, and what judges its result. */
export type SlowRead = Readonly<{ entry: Readonly<Record<string, unknown>>; act: (made: Board) => Promise<unknown>; check: (result: unknown, made: Board) => void }>;

/** What a test does while the thread's timer is watched. */
export type Act = () => Promise<void>;

/** One try of a timed call, which answers the longest gap of the timer. */
export type Try = () => Promise<number>;

/** What a brief says of the plan. */
export type BriefedPlan = Readonly<{ planDecisions?: string }>;

/** Who runs each After-merge check, by id. */
export type SeededChecks = Readonly<{ checks: Readonly<Record<string, Readonly<{ runner: string }>>> }>;
