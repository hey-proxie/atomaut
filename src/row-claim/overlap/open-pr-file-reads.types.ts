import type { gh } from "../../merge-guard/lookups.ts";
import type { GhRunner } from "./claim-b4-eligibility.types.ts";

/** A repository read for its open pull requests: its key (empty for the first tracker) and its name. */
export type KeyedRepository = { key: string; repo: string; };

/** Says one line of a failed read. */
export type LogLine = (line: string) => void;

/** What reads one repository's open pull requests: the runner, the log and the tracker's repository. */
export type OpenPrsReaders = { run: GhRunner; log: LogLine; trackerRepo: string; };

/** The lookup of a held pull request's blockers, for one row: the blocking rows, or null when the read failed. */
export type BlockersOf = (row: number) => number[] | null;

/** An open pull request as the overlap rule compares it: its files, the rows it closes, and whether a hold keeps it. */
export type OpenPrFileEntry = {
  number: number; files: string[]; changedFiles: number; closes: number[]; held: boolean; branch?: string;
  blockersOf?: BlockersOf;
};

/** The options of the open pull request read: the runner, the log, the repositories read and the tracker's repository. */
export type OpenPrFileLookupOptions = { run?: GhRunner; log?: LogLine; repos?: readonly KeyedRepository[]; trackerRepo?: string; };

/** What reads one keyed repository's open pull requests. */
export type OpenPrEntryInputs = KeyedRepository & OpenPrsReaders;

/** The options of `declaredClosedRows`: the repository the body is on, and the tracker whose rows are asked about. */
export type ClosedRowsOptions = { prRepo?: string; trackerRepo?: string; };

/** What pages a pull request's files: the runner, the log and the repository the pull request is in. */
export type PagedFilesReaders = { run: GhRunner; log: LogLine; repo: string; };

/** The options of `lookupBlockersOf`: the `gh` runner and the tracker's repository. */
export type BlockersLookupOptions = { run?: typeof gh; repo?: string; };
