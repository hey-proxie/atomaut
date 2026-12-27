/**
 * Reads the decision log back into one entry per routing, whichever shape wrote its lines. `decision-provider.ts` writes the lines; this module only reads them.
 */

/** The `outcome` of a REQUEST line: the provider was asked and nothing has come of it. An OUTCOME line's is the caller's label, and a still-open decision reads as this one. */
export const OUTCOME_ASKED = "asked";
