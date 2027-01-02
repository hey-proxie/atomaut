import type { OverlapApi } from "../../src/ticket-mode/overlap-counts/api.types.ts";

/** A checkout and its readers. */
export type Checkout = Readonly<{ api: OverlapApi; root: string }>;

/** What V8's precise coverage says of one script. */
export type CoverageScript = Readonly<{ url: string; functions: readonly Readonly<{ functionName: string; ranges: readonly Readonly<{ count: number }>[] }>[] }>;

/** One reader's line: its name, time and the calls counted. */
export type Row = Readonly<Record<string, string | number>>;

/** The two checkouts compared. */
export type Roots = Readonly<{ before: string; after: string }>;

/** What `Profiler.takePreciseCoverage` answers. */
export type Coverage = Readonly<{ result: readonly CoverageScript[] }>;
