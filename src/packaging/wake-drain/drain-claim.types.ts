/** The options of a claim by a drained role: whether the session already holds the row. */
export type ClaimAsOptions = { alreadyMine?: boolean };

/** A refused claim, with the reason it gives. */
export type RefusedClaim = { reason: string };
