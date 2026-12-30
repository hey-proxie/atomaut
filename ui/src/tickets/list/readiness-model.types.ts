import type { ReadinessView } from "../../../../src/ticket-mode/readiness/readiness.types.ts";

/** A ticket's readiness once it is scored: the score, whether it is low, and its reasons. */
export type ScoredReadiness = Extract<ReadinessView, { state: "scored" }>;
