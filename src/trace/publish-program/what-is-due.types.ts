import type { WantedRow } from "../github-reads/recent-closed-rows.types.ts";
import type { Stamp } from "./stamp.types.ts";

/** The inputs of whether a run must regenerate: the heads, the stamp, the time, the age and the gap. */
export type WhyRunInput = { heads: Record<string, string>; stamp: Stamp | null; now: number; maxAgeMs: number; minGapMs?: number };

/** The inputs of whether a page still holds: the row it is of, the stamp, the directory and the time. */
export type PageHoldsInput = { wanted: WantedRow; stamp: Stamp | null; out: string; now: number };
