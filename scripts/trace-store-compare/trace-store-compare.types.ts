/**
 * The types of `trace-store-compare.ts`.
 */

import type { Inputs } from "./child-ingest.types.ts";
import type { Side } from "./runs.types.ts";
import type { Live } from "./snapshot.types.ts";

/** What both sides of one comparison share. `moved` is each live path with its place in the snapshot. */
export type Comparison = { live: Live; checkouts: Record<Side, string>; work: string; inputs: Inputs; moved: [string, string][]; now: number; };
