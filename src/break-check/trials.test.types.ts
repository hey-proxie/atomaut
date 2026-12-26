import type { Clock, ReachingTest, Run, RunEnd, RunRequest } from "./index.types.ts";

/** How a made-up run with a fault ends. */
export type Faulty = (request: RunRequest) => RunEnd;

/** One made-up trial of a fault. */
export type TrialOf = Readonly<{ run: Run; tests?: readonly ReachingTest[]; now?: Clock }>;
