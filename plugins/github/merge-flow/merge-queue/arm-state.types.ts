/** What says whether a pull request can still merge by itself, and the id it is dequeued by. */
export type ArmState = { id: string; autoMergeRequest?: unknown; mergeQueueEntry?: unknown };
