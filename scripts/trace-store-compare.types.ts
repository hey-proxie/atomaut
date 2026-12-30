/**
 * The types of `trace-store-compare.ts`.
 */

import type { Inputs } from "./trace-store-compare/child-ingest.types.ts";
import type { Side } from "./trace-store-compare/runs.types.ts";
import type { Live } from "./trace-store-compare/snapshot.types.ts";

/** What both sides of one comparison share. `moved` is each live path with its place in the snapshot. */
export type Comparison = { live: Live; checkouts: Record<Side, string>; work: string; inputs: Inputs; moved: [string, string][]; now: number; };
