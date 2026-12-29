import type { MergedPr,Release } from "../dora/index.types.ts";

/** What the unwatched-faults reader is given: the releases and the merged pull requests of the window. */
export type ReadFaultsInput = { releases: Release[]; merged: MergedPr[] };
