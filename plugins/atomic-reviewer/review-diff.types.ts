/** A ask of the review diff seam: the pull request, the session, the base and head asked about and, when given, the repository root. */
export type ReviewDiffAsk = { pr: number; session: string; base: string; head: string; repoRoot?: string };
