import type { ClosedRowsFacts } from "./file-overlap-rule/open-pull-overlap.types.ts";
import type { BlockersOf } from "./open-pr-file-reads.types.ts";

/** The options of `fileOverlapReason`: the asking row's number, the reader of blocked rows, and the branch `--adopt` resumes. */
export type OverlapOptions = { rowNumber?: number; blockersOf?: BlockersOf; adoptedBranch?: string; };

/** The verdict of `fileOverlapReason`: the refusal if there is one, and the open pull requests with no changed file. */
export type OverlapVerdict = { reason: string | null; emptyOtherPrs: (number | string)[]; };

/** The options of `claimedRegionOverlapReason`: the asking row, the blockers reader and the open pull requests. */
export type ClaimedRegionOptions = { rowNumber?: number; blockersOf?: BlockersOf; openPrs?: ClosedRowsFacts[]; };
