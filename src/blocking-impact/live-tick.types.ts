import type { Holding } from "../blocking-impact.ts";

/** One tick of the record: the minute it is read at, and the holdings it finds. */
export type AdvanceTick = { now: number; holdings: Map<string, Holding> };
