/** A claim's moves: when it was claimed, and the last comment, commit, push and merge on it. */
export type ClaimMoves = { claimedAt: number, comment: number | null, commit: number | null, push: number | null,
  openPrs: { createdAt?: string, labels?: ({ name?: string } | string)[], number?: number, repoKey?: string, reviewDecision: import("../../claims/idle-claimant.types.ts").IdlePr["reviewDecision"],
  checksPending?: boolean }[], mergedAt: number | null };

/** The claim moves of a tick by row, and the rows whose facts were not read, with why. */
export type ClaimFactsOfTick = { moves: Map<number, ClaimMoves>, skipped: Map<number, string> };
