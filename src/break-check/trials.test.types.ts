import type { Clock, Fault, ReachingTest, Run, RunEnd, RunRequest } from "./index.types.ts";

/** How a made-up run with a fault ends. */
export type Faulty = (request: RunRequest) => RunEnd;

/** One made-up trial of a fault. */
export type TrialOf = Readonly<{ run: Run; tests?: readonly ReachingTest[]; now?: Clock }>;

/** A made-up trial of a whole command: how its unbroken run ends, over which faults and by which clock. */
export type WholeCommandOf = Readonly<{ end?: Partial<RunEnd>; faults?: readonly Fault[]; now?: Clock }>;
