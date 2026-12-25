/** A row the pull request closes: its number, its title when known, and its labels. */
export type ClosedRow = { number: number; title?: string; labels: string[]; };

/** A closed row as the claim check reads it: its number and labels. */
export type ClosedRowLabels = Pick<ClosedRow, "number" | "labels">;

/** The refusals split by the `--allow-claimed-close` override: those it covers, and those that survive it. */
export type ClaimReasonSplit = { overridden: string[]; remaining: string[]; };
