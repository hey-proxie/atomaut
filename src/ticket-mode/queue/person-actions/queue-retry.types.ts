import type { RequeueWhy } from "../run-log.types.ts";

/** How a retry is made: when, why it was requested, and `by` the board when no person asked for it. */
export type RetryOptions = { now: number; why?: RequeueWhy; by?: "board" };
