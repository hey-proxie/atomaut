import type { ReviewLimits } from "./limit-words.types.ts";

/** A reader of the review limits, whose answer is kept for a minute. */
export type ReviewLimitsReader = () => Promise<ReviewLimits>;
