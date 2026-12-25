// @ts-check

import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/** The listings in a row a run was missing from, and when a quick look last found it missing, when one did. */
export type Miss = Readonly<{ count: number; lookedAt?: number }>;

/** A change to the queue, which gives back the queue it makes. */
export type QueueChange = (queue: Queue) => Queue;

/** A change to the queue made for one entry, which is named by its ticket's key. */
export type KeyedQueueChange = (queue: Queue, key: string) => Queue;

/** The part of a run's record that holds its pane, when it has one. */
export type PaneRecord = Readonly<{ pane?: string }>;
