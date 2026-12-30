import type { TraceEvent } from "../../store.ts";

/** The keys of the pull requests of one row repository, and which rows each closes. */
export type Keys = { rowRepo: string; org: string; prRows: Map<string, number[]>; rowPrs: Map<number, string[]> };

/** The events of the store, indexed for the map: turns, wakes and compactions by row, and the events of each pull request or row. */
export type EventIndex = { turns: Map<number, TraceEvent[]>; wakes: Map<number, TraceEvent[]>; compactions: Map<number, TraceEvent[]>; ofPr: Map<string, TraceEvent[]>; ofRow: Map<number, TraceEvent[]>; bySession: Map<string, TraceEvent[]> };

/** The inputs of recording that a pull request closes rows: the two maps, the pull request key, and its rows. */
export type CloseRowsInput = { maps: ClosedMaps; key: string; rows: number[] };

/** The two maps of the pull requests a row closes, both ways: the rows of each pull request, and the pull requests of each row. */
export type ClosedMaps = { prRows: Map<string, number[]>; rowPrs: Map<number, string[]> };
