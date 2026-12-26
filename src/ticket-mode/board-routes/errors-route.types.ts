import type { OwnJournal } from "../../monitoring/own-journal/reader.types.ts";
import type { ErrorsAsk } from "../failure-alerts/errors.types.ts";

/** What the route reads through: the board's clock, VictoriaLogs' address, or null when this board is told of none, and then this host's own journal. */
export type ErrorsRouteDependencies = Readonly<{ now: () => number; monitoringLogs?: string | null; journal?: OwnJournal }>;

/** The request the errors route is given: its method, its path and its query. */
export type ErrorsRouteRequest = Readonly<{ method: string; path: string; query: URLSearchParams }>;

/** How far back one source is read, and what is said of a `since` before that. */
export type SourceReach = Readonly<{ backMs: number; refusal: string }>;

/** The ask a query names, or the reason it names none. */
export type ErrorsAskOutcome = Readonly<{ ask: ErrorsAsk }> | Readonly<{ error: string }>;
