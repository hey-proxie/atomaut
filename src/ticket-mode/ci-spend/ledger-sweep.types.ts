import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/** Says one line of the log. */
export type SayLine = (line: string) => void;

/** What the sweep acts on: the ledger's file, the queue as it now is, the clock, and the log. */
export type CiLedgerDependencies = Readonly<{ path: string; queue: () => Queue; now: () => number; say?: SayLine }>;

/** What a test works with: the ledger's path, a queue it may replace, the log's lines, and the sweep over them. */
export type SweepState = Readonly<{ path: string; hold: (queue: Queue) => void; said: string[]; sweep: () => void; queue: () => Queue }>;

/** The sweep the ledger runs, as the server schedules it. */
export type LedgerSweep = () => void;

/** A test's run over a state directory of its own. */
export type SweepUse = (state: SweepState) => void;

/** A sweep the server asked to be run later, and after how many milliseconds. */
export type ScheduledSweep = { run: () => void; ms: number };
