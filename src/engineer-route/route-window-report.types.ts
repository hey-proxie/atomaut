import type { measuresOf } from "../trace/reports/haiku-tier-report-program/row-measures.ts";
import type { eventsForRow } from "../trace/store/subjects/events-for-row.ts";

/** One row's reading from the decision log: its route and window, its outcome, and whether it was verdicted too small. */
export type WindowReading = { row: number; route: string; windowK: number; outcome: string | null; tooSmall: boolean };

/** What the trace store measured of a row: its most compactions in one session and its priced cost. */
export type WindowFacts = { compactions: number; costUsd: number };

/** The trace functions the report reads a row's measures with, so a test can stand in for them. */
export type TraceFunctions = { eventsForRow: typeof eventsForRow; measuresOf: typeof measuresOf };

/** The verdict on a row: the window it was at, and the compactions the trace store measured. */
export type WindowVerdict = { window: string; compactions: number };

/** A line of the decision log, as far as the window report reads it: its use, its row id, and its outcome. */
export type DecisionLogLine = { use?: unknown; id?: unknown; outcome?: unknown };
