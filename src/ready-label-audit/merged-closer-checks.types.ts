/** A pull request that would close an issue: its number, its state, and when it merged, if it did. */
export type ClosingPrRef = { number: number, state: string, mergedAt: string | null };

/** An open row that a merged pull request already closes, or that was reopened after that merge. */
export type AlreadyMergedRow = { number: number, title: string, state: "ALREADY-MERGED", closedBy: number, mergedAt: string } | { number: number, title: string, state: "REOPENED-AFTER-MERGE", closedBy: number, mergedAt: string, reopenedAt: string };

/** An already-merged row that was reopened after the merge that declared it closed. */
export type ReopenedRow = Extract<AlreadyMergedRow, { state: "REOPENED-AFTER-MERGE" }>;

/** A closed pull request that never merged: its number, and the time it merged, which is null. */
export type ClosedPr = { number: number, mergedAt: string | null };

/** A closed row that rests only on a pull request that never merged: its number, title, close time, and that pull request. */
export type SoleUnmergedCloserRow = { number: number, title: string, closedAt: string, closedBy: number };

/** What the closed, unmerged pull requests name: how many were read, the issues they name, and the closed rows that rest only on them. */
export type SoleUnmergedRead = { prCount: number; referencedIssues: number[]; flagged: SoleUnmergedCloserRow[]; };

/** One closing reference: the issue number and a pull request that would close it. */
export type CloserPair = { issue: number; pr: number; };
