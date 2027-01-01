import type { OutcomeReview, OutcomeRound } from "../outcomes/index.types.ts";

/** A run as the scorecard tests build it. */
export type Run = Readonly<{ since: number; rounds: OutcomeRound[]; prs?: number[]; reviews?: OutcomeReview[] }>;
