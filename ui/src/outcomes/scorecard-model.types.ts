import type { Measure } from "../api/types.ts";

/** A measure that is a value, and no floor under one. */
export type Exact = Measure & Readonly<{ value: number }>;

/** What the section asks `/api/retro` for: a query, or null for a period that ends before the scorecard reaches, and whether the period asked is shorter than the page's. */
export type ScorecardAsked = Readonly<{ query: string | null; isShortened: boolean }>;

/** One figure as the table draws it. */
export type ScorecardRow = Readonly<{ name: string; value: string; isEstimate: boolean; outOf: string; change: string; notes: readonly string[] }>;
