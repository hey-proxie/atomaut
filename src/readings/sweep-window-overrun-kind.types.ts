import type { ClaimComment } from "./index.types.ts";

/** What a claim on a sweep reads back: whether the claim held, and why it did not when it did not. */
export type ClaimedVerdict = { claimed: boolean; reason?: string };

/** The options of a claim on a sweep: whether the notice the sweep posts was refused. */
export type ClaimOnSweepOptions = { noticeRefused?: boolean };

/** The options of the fake world a claim reads: the sweep row's comments. */
export type ClaimWorldOptions = { comments: ClaimComment[] };
