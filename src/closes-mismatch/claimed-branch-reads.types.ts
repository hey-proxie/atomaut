import type { RowComment } from "../claims/claim-record.types.ts";

/** What the PR's head says: its branch, and whether it comes from a fork (a fork's branch name is nobody's claim). */
export type PrHead = { branch: string, fork: boolean };

/**
 * An open claimed row as the lookup read it. `unreadable` is true when the row has more comments than the window read and the claim
 * record is not among them: the record may exist, so the row can be neither matched nor ruled out.
 */
export type ClaimedRow = { number: number, repo?: string, comments: RowComment[], unreadable: boolean };

/**
 * The open claimed rows of every tracker asked, and the trackers that could not be read at all. A bare array of rows is the one-tracker shorthand
 * `claimedBranchReport` takes (`repo` absent: the default tracker's).
 */
export type ClaimedRows = { rows: ClaimedRow[], unreadTrackers: string[] };

/** The two reads the third direction makes, injectable so the wiring is testable without GitHub. */
export type ClaimedBranchReads = { head: (prNumber: number, prRepository: string) => PrHead | null, rows: (prRepository: string) => ClaimedRow[] | ClaimedRows | null };

/** Reads the open claimed rows of one tracker, `null` when it could not be read */
export type ClaimedRowReader = (repository: string) => ClaimedRow[] | null;

/** Runs one `gh` call with its arguments and returns what it printed */
export type GhRunner = (commandArguments: string[]) => string;
