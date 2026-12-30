import type { BarsAndWaits } from "./row-model.types.ts";

/** The first and last instants a picture covers, in milliseconds. */
export type AxisBounds = { start: number; end: number; };

/** Where one lane sits in the picture, and the bars and waits it holds. */
export type LanePlacement = { name: string; top: number; model: BarsAndWaits; xOf: (ms: number) => number; };

/** An item packed into a row of its lane. */
export type PackedItem<T> = T & { row: number; };

/** The first and last coordinates of an item placed in a lane. */
export type ItemBounds = { x0: number; x1: number; };
