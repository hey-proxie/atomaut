import type { waterfall } from "../waterfall/waterfall.ts";

/** One merged row's waterfall, as `waterfall` builds it. */
export type Waterfall = ReturnType<typeof waterfall>;

/** The wall-clock milliseconds and dollars of a set of rows, which the phase shares are a part of. */
export type WholeTotals = { wallClockMs: number; dollars: number; };
