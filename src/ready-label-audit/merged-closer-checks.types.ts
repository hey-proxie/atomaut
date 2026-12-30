/** A pull request that would close an issue: its number, its state, and when it merged, if it did. */
export type ClosingPrRef = { number: number, state: string, mergedAt: string | null };

/** An open row that a merged pull request already closes, or that was reopened after that merge. */
export type AlreadyMergedRow = { number: number, title: string, state: "ALREADY-MERGED", closedBy: number, mergedAt: string } | { number: number, title: string, state: "REOPENED-AFTER-MERGE", closedBy: number, mergedAt: string, reopenedAt: string };

/** An already-merged row that was reopened after the merge that declared it closed. */
export type ReopenedRow = Extract<AlreadyMergedRow, { state: "REOPENED-AFTER-MERGE" }>;
