import type { Route } from "./route-shapes.types.ts";

/** One outcome line to write: the row's number, the route the provider picked, and the route the fallback would have taken, if any. */
export type OutcomeLineInput = { n: number; provider: Route; fallback: Route | null };

/** What the guard read, as far as the test checks whether it is costlier: the one flag. */
export type CostlierReading = { costlier: boolean };
