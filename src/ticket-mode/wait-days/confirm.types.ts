import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/** What a pool has asked of one pull request: when last, when the host first said merged, and whether a second read since agreed. */
export type Asked = { at: number; mergedAt?: number; confirmed?: true };

/** The queue a pass sees at a clock time, such as `15:15`. */
export type QueueAt = (clock: string) => Queue;
