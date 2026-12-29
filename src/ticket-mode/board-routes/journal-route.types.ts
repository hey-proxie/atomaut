import type { JournalAsk } from "../failure-alerts/journal.types.ts";

/** What the route reads through: the board's clock, and VictoriaLogs' address, absent when this board is told of none. */
export type JournalRouteDependencies = Readonly<{ now: () => number; monitoringLogs?: string }>;

/** The request the journal route is given: its method, its path and its query. */
export type JournalRouteRequest = Readonly<{ method: string; path: string; query: URLSearchParams }>;

/** The ask a query names, or the reason it names none. */
export type JournalAskOutcome = Readonly<{ ask: JournalAsk }> | Readonly<{ error: string }>;
