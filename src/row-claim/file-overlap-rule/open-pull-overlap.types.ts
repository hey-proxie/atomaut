import type { BlockersOf } from "../open-pr-file-reads.types.ts";

/** What an open pull request declares it closes: a list of rows, or one row written bare. */
export type ClosesValue = number[] | number;

/** An open pull request as B4 compares it: its changed files, the count GitHub reports for them, the rows it closes, and whether a hold keeps it. */
export type OtherPr = {
  number: number; files: string[]; changedFiles: number; closes?: ClosesValue;
  held?: boolean; blockersOf?: BlockersOf; repo?: string; repoKey?: string; branch?: string;
};

/** What is known of the row asking, and where a pull request with no changed file is noted. */
export type Asking = { rowNumber: number | null; blockersOf?: BlockersOf; adoptedBranch: string | null; emptyOtherPrs: (number | string)[]; };

/** A held pull request's facts, as the check that it waits on the asking row reads them. */
export type HeldPrFacts = { held?: boolean; closes?: ClosesValue; blockersOf?: BlockersOf; };

/** The rows a pull request declares it closes, as read from its `closes` field. */
export type ClosedRowsFacts = { closes?: ClosesValue; };

/** An open pull request as the own-work check reads it: its number, its declared rows, its branch and its repository. */
export type OwnPrFacts = { number: number; closes?: ClosesValue; branch?: string; repo?: string; };

/** A pull request or row named by its number and, when it is not the first repository's, its repository. */
export type NamedPr = { number: number; repo?: string; };

/** A pull request whose file list cannot be compared: its number, its files, the count GitHub reports, and its repository. */
export type IncomparablePr = { number: number; files: string[]; changedFiles: number; repo?: string; };
