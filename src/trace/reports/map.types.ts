import type { PullRequest } from "../../readings/wakes-per-row.ts";
import type { TraceEvent } from "../store.ts";

/** The filters of the map: a repository, a Monday-first week and a wake cause. */
export type MapFilter = { repo?: string; week?: number; cause?: string };

/** A time window in ms: from `from`, up to but not including `to`. */
export type TimeWindow = { from: number; to: number };

/** The inputs of the map: the store's events, the pull requests, the row repository, the window and the filter. */
export type MapInput = { events: TraceEvent[]; pulls: PullRequest[]; rowRepo: string; window: TimeWindow; filter?: MapFilter };

/** The inputs of the page: the map's inputs and the time the page says it was made. */
export type MapPageInput = MapInput & { generatedAt: number };

/** A drawn edge read back from the page: its rows and stroke width. */
export type DrawnEdge = { rows: number; stroke: number };

/** The options of a test's fixture turn: its cost, and the fields it adds. */
export type TurnOptions = { cost: number | null; extra?: Partial<TraceEvent> };

/** The fields of a fixture event that are not its kind, source or time. */
export type EventBase = { source: TraceEvent["source"]; extra: Partial<TraceEvent> };

/** The options of a fixture pull request's event. */
export type PrEventOptions = { number: number; repo: string | null; extra?: Partial<TraceEvent> };

/** The options of a fixture pull request. */
export type PullOptions = { row: number; mergedIso: string };
