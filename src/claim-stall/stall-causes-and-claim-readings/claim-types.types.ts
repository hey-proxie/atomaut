/** The shapes a claim's facts, its reading and the reading's context take, and the pull request and claim-input shapes the claim-stall readings consume. */

/**
 * keyed by row number, one memory or the other per row: a nudge (`idle` when it was the idle-claimant's, #2999), the tick a session was first found gone, or the tick a holder was first found idle.
 */
export type StallState = Record<string, { session: string, nudgedAt?: number, goneSince?: number, idleSince?: number, idle?: boolean, nudges?: number }>;
