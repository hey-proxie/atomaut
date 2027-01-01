/**
 * Types of `report.ts`.
 */
import type { Outcome } from "./results.types.ts";

/** Whether a trial that ended this way gets its own line. */
export type OutcomePredicate = (outcome: Outcome) => boolean;
