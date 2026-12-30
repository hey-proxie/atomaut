import type { OwnJournal } from "../../monitoring/own-journal/reader.types.ts";
import type { ErrorsAsk } from "../failure-alerts/errors.types.ts";

/** What the route reads through: the board's clock, VictoriaLogs' address, the metrics address where the other host's read door stands when there is no VictoriaLogs', and this host's own journal. */
export type ErrorsRouteDependencies = Readonly<{ now: () => number; monitoringLogs?: string; monitoringMetrics?: string; journal?: OwnJournal }>;

/** A read through the door: its address, the journal that stands in for it, and the time of the ask. */
export type DoorReach = Readonly<{ address: string; journal: OwnJournal; now: number }>;

/** The body of a refusal. */
export type Refusal = Readonly<{ error: string }>;

/** The request the errors route is given: its method, its path and its query. */
export type ErrorsRouteRequest = Readonly<{ method: string; path: string; query: URLSearchParams }>;

/** How far back one source is read, and what is said of a `since` before that. */
export type SourceReach = Readonly<{ backMs: number; refusal: string }>;

/** The ask a query names, or the reason it names none. */
export type ErrorsAskOutcome = Readonly<{ ask: ErrorsAsk }> | Readonly<{ error: string }>;
