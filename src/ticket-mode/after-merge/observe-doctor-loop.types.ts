// @ts-check

/** The minute readings a doctor-loop test writes: the board's p99 for a minute, whether a run was live, and when the page reads were taken. */
export type Minutes = Readonly<{ p99Ms?: (minute: number) => number; live?: number; readAt?: number }>;

/** A timed row of the doctor-loop test: its p99 and its read, in milliseconds. */
export type TimedRow = Readonly<{ p99Ms: number; readMs: number }>;

/** The slow reading from before the window and the quick one inside it. */
export type RowPair = Readonly<{ slow: TimedRow; quick: TimedRow }>;
