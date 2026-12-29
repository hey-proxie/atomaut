/** A merged pull request as the reconciliation reads it: its number, and its merge commit when GitHub reports one. */
export type MergedPull = { number: number; mergeCommit?: { oid?: string; }; };
