import type { Measure } from "../api/types.ts";

/** A measure that is a value, and no floor under one. */
export type Exact = Measure & Readonly<{ value: number }>;

/** What the section asks `/api/retro` for: a query and whether its period is shorter than the page's, or null and why there is nothing to ask. */
export type ScorecardAsked = Readonly<{ query: string; isShortened: boolean }> | Readonly<{ query: null; why: string }>;

/** One figure as the table draws it. */
export type ScorecardRow = Readonly<{ name: string; value: string; isEstimate: boolean; outOf: string; change: string; notes: readonly string[] }>;
