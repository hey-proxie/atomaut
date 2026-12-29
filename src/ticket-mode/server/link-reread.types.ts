import type { Blocker } from "../../plugins/contracts/tracker-records.types.ts";

/** What a test of a link write holds and counts of its fake tracker and its clock. */
export type TrackerState = { read: (keys: readonly string[]) => Promise<Map<string, Blocker[]>>; reads: string[][]; unlinks: number; now: number };
