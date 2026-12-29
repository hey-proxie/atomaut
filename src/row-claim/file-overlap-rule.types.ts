import type { GhRunner } from "./claim-b4-eligibility.types.ts";
import type { BlockersOf } from "./open-pr-file-reads.types.ts";

/** A predicate over one repo-relative path. */
export type PathPredicate = (path: string) => boolean;

/** What an open pull request declares it closes: a list of rows, or one row written bare. */
export type ClosesValue = number[] | number;

/** An open pull request as B4 compares it: its changed files, the count GitHub reports for them, the rows it closes, and whether a hold keeps it. */
export type OtherPr = {
  number: number; files: string[]; changedFiles: number; closes?: ClosesValue;
  held?: boolean; blockersOf?: BlockersOf; repo?: string; repoKey?: string; branch?: string;
};

/** The options of `fileOverlapReason`: the asking row's number, the reader of blocked rows, and the branch `--adopt` resumes. */
export type OverlapOptions = { rowNumber?: number; blockersOf?: BlockersOf; adoptedBranch?: string; };

/** The verdict of `fileOverlapReason`: the refusal if there is one, and the open pull requests with no changed file. */
export type OverlapVerdict = { reason: string | null; emptyOtherPrs: (number | string)[]; };

/** What is known of the row asking, and where a pull request with no changed file is noted. */
export type Asking = { rowNumber: number | null; blockersOf?: BlockersOf; adoptedBranch: string | null; emptyOtherPrs: (number | string)[]; };

/** A held pull request's facts, as the check that it waits on the asking row reads them. */
export type HeldPrFacts = { held?: boolean; closes?: ClosesValue; blockersOf?: BlockersOf; };

/** The rows a pull request declares it closes, as read from its `closes` field. */
export type ClosedRowsFacts = { closes?: ClosesValue; };

/** An open pull request as the own-work check reads it: its number, its declared rows, its branch and its repository. */
export type OwnPrFacts = { number: number; closes?: ClosesValue; branch?: string; repo?: string; };

/** A claimed row with the Region entries it holds. */
export type ClaimedRow = { number: number; files: string[]; };

/** The options of `claimedRegionOverlapReason`: the asking row, the blockers reader and the open pull requests. */
export type ClaimedRegionOptions = { rowNumber?: number; blockersOf?: BlockersOf; openPrs?: ClosedRowsFacts[]; };

/** What is given of the asking row when a claimed row is compared with it. */
export type ClaimedOverlapGiven = { rowNumber: number | null; countedByPr: Set<number>; blockersOf?: BlockersOf; };

/** A claimed row as the claim's own read gives it: its number, its Region entries and the rows blocking it. */
export type ClaimedRegion = { number: number; files: string[]; blockedBy: number[]; };

/** The options of the claimed-row read: the runner, the tracker and the root files Region entries are anchored to. */
export type ClaimedRegionsLookupOptions = { run?: GhRunner; repo?: string; rootFiles?: Set<string>; };

/** The root files of the tree that root-level Region entries are anchored to. */
export type RootFilesOption = { rootFiles?: Set<string>; };

/** A pull request or row named by its number and, when it is not the first repository's, its repository. */
export type NamedPr = { number: number; repo?: string; };

/** A pull request whose file list cannot be compared: its number, its files, the count GitHub reports, and its repository. */
export type IncomparablePr = { number: number; files: string[]; changedFiles: number; repo?: string; };

/** An open row as the claimed-row reservation reads it: its number, labels, body and the rows blocking it. */
export type RegionRow = LooselyLabelled & { number?: unknown; body?: unknown; blockedBy?: { nodes?: { number?: unknown }[] } };

/** Anything with labels, each a name or an object naming it, as the code host answers them. */
export type LooselyLabelled = { labels?: readonly unknown[] };

/** A label given as an object with its name. */
export type NamedLabel = { name: unknown };
