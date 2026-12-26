import type { writeFileSync } from "node:fs";

/** What the board wrote: when, over how long, and how many attempts were made and failed. */
export type CallCounts = Readonly<{ at: number; windowMs: number; calls: number; failures: number }>;

/** The log of attempts: `record` each, `counts` what the window holds. */
export type CallLog = Readonly<{ record: (isFailed: boolean) => CallCounts }>;

/** The settings of a call log: the state folder, the clock and the file writer. */
export type CallLogOptions = Readonly<{ stateDir: string; now?: () => number; write?: typeof writeFileSync }>;

/** One attempt of a call to Linear, when it was made and whether it failed. */
export type Attempt = { at: number; failed: boolean };

/** Writes the counts of an attempt to the snapshot file when they are due, given the attempt's `isFailed`. */
export type SnapshotKeeper = (counts: CallCounts, isFailed: boolean) => void;
