/**
 * The types of `window-reports.ts`.
 */

import type { LedgerEntry,PullRequest } from "../../readings/wakes-per-row.ts";

/** The inputs of reading the changed paths of the home's merged pull requests. */
export type HomeMergePathsRead = { rowRepo: string; since: number; };

/** The inputs of the weekly readings of the wakes per row. */
export type WeeklyReadRun = { starts: number[]; pulls: PullRequest[]; rowRepo: string; claims: Map<number, number>; ledger: LedgerEntry[]; cache: string; };
