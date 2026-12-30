import type { MergedRowState } from "../../../readings/wakes-per-row.types.ts";
import type { MapFilter, TimeWindow } from "../map.types.ts";
import type { modelOf } from "./across-rows.ts";
import type { EventIndex } from "./event-index.types.ts";
import type { RowPath } from "./row-path.types.ts";

/** A row number alone. */
export type RowRef = { row: number };

/** The model the map builds over the rows the filters keep. */
export type MapModel = ReturnType<typeof modelOf>;

/** A value of the store and how many rows have it. */
export type Tally<T> = { value: T; rows: number };

/** A step between two phases, and how many rows took it. */
export type Edge = { from: string; to: string; rows: number };

/** The parts a model is built from: the window, the filter, the merged rows read and kept, the event index and the rows' paths. */
export type ModelParts = { window: TimeWindow; filter: MapFilter; population: MergedRowState[]; chosen: MergedRowState[]; index: EventIndex; rows: RowPath[] };
