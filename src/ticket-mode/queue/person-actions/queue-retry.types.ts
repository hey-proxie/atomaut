import type { RequeueWhy } from "../run-log.types.ts";

/** How a retry is made: when, and why it was requested. */
export type RetryOptions = { now: number; why?: RequeueWhy };
