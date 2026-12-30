import type { ClaimedRow } from "./closes-mismatch-check/closes-mismatch-check-program.ts";

/** The pull request's head branch, and the claimed rows of its own tracker and of the second one, that the end-to-end `gh` answers from. */
export type ClaimedWorld = { headRef: string; rows: ClaimedRow[]; other: ClaimedRow[]; };
