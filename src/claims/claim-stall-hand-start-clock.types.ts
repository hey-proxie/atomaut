import type { HostReads } from "../claim-stall/stall-causes-and-claim-readings/git-reads.types.ts";

/** The options of reading a row's facts in the clock tests: its comments, its label history, the moment read, and whether the facts are given `now`. */
export type ReadOptions = { comments?: object[]; labelEvents?: HostReads["labelEvents"]; now?: number; withNow?: boolean };
