import type { MergedPr, OpenPr } from "../../../pulls/approved-unqueued-program.ts";

export type DaysWorld = { repo: string; now: number; readingRow: number };

/** What a case seeds: the comments on the reading's row, the numbers of the pull requests auto-merge is requested on, the merged ones, and the tick's open list. */
export type Seed = { comments?: { id: number; body: string }[]; armed?: number[]; merged?: MergedPr[]; prs?: OpenPr[] };

/** The pull request a case opens in the tick's world: its number, whether auto-merge is requested on it, and when it was created. */
export type OpenPullSeat = { number: number; armed: boolean; createdAt: string };
