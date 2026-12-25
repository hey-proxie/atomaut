import type { Reading } from "./retro-window-and-journal-patterns.types.ts";

/**
 * What the readings file said: `none` is a file that is absent or empty (a first day), `unreadable` is one that could not be read or holds no line that parses, and the two NEVER share a verdict. `ioError` marks the unreadable that is the disk's, where appending could write a second line for a date.
 */
export type Readings = { status: "none" | "read" | "unreadable", entries: Reading[], ioError: boolean, text: string };

/**
 * `undefined` is a metric with nothing to measure today (no regression opened), which is neither a failure to read nor a 0
 */
export type Verdict = "better" | "worse" | "same" | "no baseline" | "unknown" | "undefined" | "paused";

/** What a verdict compares: the metric's id, which way is better, its earlier reading file as read, and today's number, or null when it was not read. */
export type VerdictInput = { better: "lower" | "higher"; previous: { status: string; numbers?: Record<string, number | null>; }; id: string; current: number | null; };

/** The earlier reading when there is none to compare with: the file is absent, or it could not be read. */
export type PreviousMissing = { status: "none" | "unreadable" };

/** The latest earlier reading: its date, and its numbers, with the repositories that were merged in that day when it has them. */
export type PreviousRead = { status: "read"; date: string; numbers: Record<string, number | null>; mergedRepositories?: string[] };

/** The latest earlier reading, or the reason there is none. */
export type PreviousReading = PreviousMissing | PreviousRead;
