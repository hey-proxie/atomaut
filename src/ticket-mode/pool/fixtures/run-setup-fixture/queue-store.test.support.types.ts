/** The shape of a queue held in memory. */

import type { Queue } from "../../../queue/queue-entries-and-outcomes.ts";

/** A queue held in memory: read whole, and replaced whole. */
export type QueueStore = { get: () => Queue; set: (queue: Queue) => void };
