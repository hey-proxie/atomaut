import type { BoardRow } from "../index.types.ts";

/** The options of one open row in the milestone-clock tests: its labels, its age, its body, its milestone and the rows that block it. */
export type RowOptions = { labels?: string[]; createdMinutesAgo: number; body?: string; milestone?: unknown; blockedBy?: number[] };

/** One state the milestone-clock tests check: the case's name, the oldest row, and what the order must say and what it must owe. */
export type StateCase = [string, BoardRow, RegExp, RegExp];

/** The inputs of one milestone-clock tick: the open rows, the pull requests read, and the minutes since the last merge. */
export type ClockTickInputs = { rows: BoardRow[] | null; prs?: Record<string, unknown>[] | null; lastMerge?: number | null };

/** One reading of the org-health tick, identified by the signal it reports. */
export type SignalReading = { signal: string };
