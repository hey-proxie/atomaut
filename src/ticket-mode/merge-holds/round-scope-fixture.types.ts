import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/** What a test's board holds that its passes change: the queue and the clock. */
export type BoardState = { queue: Queue; now: number };

/** A change of the queue, as one of its transitions makes it. */
export type QueueChange = (before: Queue) => Queue;
