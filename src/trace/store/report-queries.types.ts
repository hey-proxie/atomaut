/**
 * The types of `report-queries.ts`: what a report selects, and what it is given.
 */
import type { TraceEvent } from "./event-types.ts";
import type { Location } from "./index.types.ts";

/** The rows and pull requests a report is about. */
export type Subjects = { rows: number[]; prs: number[]; };

/** The kinds and the span of time a report counts, each left out for no limit. */
export type KindSelection = { kinds?: TraceEvent["kind"][]; from?: number; to?: number; };

/** A turn's place in the store, and when it ended. */
export type TurnEntry = Location & { at: number; };

/** The count a query answers with. */
export type CountRow = { count: number; };

/** Takes one event of a pass over the store. */
export type EventTaker = (event: TraceEvent) => void;

/** The events a command reads, and how many the store holds. */
export type ReportedEvents = { events: TraceEvent[]; count: number; };

/** A span of time, both ends counted. */
export type Span = { from: number; to: number };
