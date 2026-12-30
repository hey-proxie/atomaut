import type { BlockersOf } from "../open-pr-file-reads.types.ts";

/** A claimed row with the Region entries it holds. */
export type ClaimedRow = { number: number; files: string[]; };

/** What is given of the asking row when a claimed row is compared with it. */
export type ClaimedOverlapGiven = { rowNumber: number | null; countedByPr: Set<number>; blockersOf?: BlockersOf; };
