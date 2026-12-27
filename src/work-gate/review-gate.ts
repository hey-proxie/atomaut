/**
 * This file is the reading of the marker and nothing else: the decision lives in `reviewGateOf` (pr-orders.ts), the read in
 * `withCheckMarkers` (causes/pr-reviews.ts), so the parser has no `gh` and no state directory.
 * The marker is the contract with the checks that write it: a check with no marker, or one naming another act, is a code failure.
 */

/** The acts a check may name as its remedy. Anything else on the line (`edit`, a typo) names no act the gate knows, so it is no marker. */
export const CLEARED_BY = Object.freeze({ REVIEW: "review", HUMAN: "human" });
