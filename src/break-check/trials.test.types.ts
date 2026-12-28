import type { Clock, Fault, ReachingTest, Run, RunEnd, RunRequest } from "./index.types.ts";

/** How a made-up run with a fault ends. */
export type Faulty = (request: RunRequest) => RunEnd;

/** One made-up trial of a fault. */
export type TrialOf = Readonly<{ run: Run; tests?: readonly ReachingTest[]; now?: Clock }>;

/** A made-up trial of a whole command: how its unbroken run ends, over which faults and by which clock. */
export type WholeCommandOf = Readonly<{ end?: Partial<RunEnd>; faults?: readonly Fault[]; now?: Clock }>;

/** A made-up trial of a fault that one changed test reaches: how that test ends without the fault (`none`: it reports nothing), and after how many runs with the fault the time ends. */
export type ChangedTrial = Readonly<{ unbroken?: string; ends?: number; tests?: readonly ReachingTest[] }>;

/** Made-up helpers: how many further jobs are added at the start, whether they are wanted, and whether a copy can be made. */
export type HelpingWith = Readonly<{ adding?: number; isWanted?: () => boolean; prepare?: (job: number) => Promise<boolean> }>;
