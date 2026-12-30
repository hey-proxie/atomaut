import type { CheckedOutcome } from "../outcome.types.ts";

/** Builds an accepted outcome from the reason its file gave. */
export type OutcomeOfReason = (reason: string) => CheckedOutcome;
