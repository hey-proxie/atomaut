/** A row as the orphaned-row report reads it: its number, state and labels */
export type RowState = { number: number; state: string; labels: string[]; };

/** Reads one row by its number, `null` when it cannot be read */
export type RowLookup = (rowNumber: number) => RowState | null;

/** Posts a comment on one row */
export type RowComment = (rowNumber: number, text: string) => void;

/** The lookup and the comment the orphaned-row report is wired with */
export type OrphanedRowEffects = { lookupRow: RowLookup; comment: RowComment; };

/** The merged pull request whose branch named a row, as the report is made for it */
export type OrphanedRowPullRequest = { branch: string | null; prNumber: string; sha: string; declaration: string; };

/** The row the report is about, read, and the pull request facts it quotes */
export type OrphanedRowReportInput = { row: RowState | null; prNumber: string; sha: string; branch: string; declaration: string; };

/** What to post on a row: the row's number and the comment text */
export type OrphanedRowReport = { number: number; comment: string; };

/** The facts of the pull request quoted in the report */
export type OrphanedRowFacts = { prNumber: string; sha: string; branch: string; declaration: string; };
