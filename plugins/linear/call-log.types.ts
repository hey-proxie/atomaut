
/** What the board wrote: when, over how long, and how many attempts were made and failed. */
export type CallCounts = Readonly<{ at: number; windowMs: number; calls: number; failures: number }>;

/** The log of attempts: `record` each, `counts` what the window holds. */
export type CallLog = Readonly<{ record: (isFailed: boolean) => CallCounts }>;

/** The settings of a call log: the state folder, the clock and the file writer. */
export type CallLogOptions = Readonly<{ stateDir: string; now?: () => number; write?: SnapshotWrite }>;

/** Writes the snapshot's text to its file, making its folder first. THROWS when it cannot. */
export type SnapshotWrite = (file: string, text: string) => void;

/** One attempt of a call to Linear, when it was made and whether it failed. */
export type Attempt = { at: number; failed: boolean };

/** Writes the counts of an attempt to the snapshot file when they are due, given the attempt's `isFailed`. */
export type SnapshotKeeper = (counts: CallCounts, isFailed: boolean) => void;
