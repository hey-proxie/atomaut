import type { OutcomeWindow } from "./rollup.types.ts";

/** What the route reads: the board's state folder, the host file and the clock. */
export type OutcomesReads = Readonly<{ stateDir: string; hostPath: string; now: number }>;

/** What a rollup reads: the board's state folder, the host file the prices are read from, and the window it covers. */
export type RollupRead = { stateDir: string; hostPath: string; window: OutcomeWindow };
