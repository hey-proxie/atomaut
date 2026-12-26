import type { HostReads } from "../claim-stall/stall-causes-and-claim-readings/git-reads.types.ts";
import type { MergedPr } from "../claim-stall/stall-causes-and-claim-readings.ts";

/** The inputs of one reading of a row in the hand-start tests: its comments, the pull requests merged for it, and its label events. */
export type ReadingInput = { comments: object[]; merged: MergedPr[]; labelEvents?: HostReads["labelEvents"] };
/** A reading that was released by a merged pull request, read off its number. */
export type MergedPrOf = { mergedPr?: number };
