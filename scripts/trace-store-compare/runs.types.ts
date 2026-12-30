/**
 * The types of `runs.ts`.
 */

import type { Answer } from "./child-ingest.types.ts";

/** Which of the two checkouts a run is of. */
export type Side = "before" | "after";

/** One run's copy of the store, and the answer of the run over it. */
export type Run = { store: string; answer: Answer; };
