/** It is pure: this file does no I/O and reads no state. */

/** What a request that asked "Queue them" queues its tickets on: the saved choice's `model` and `effort` when it was made, and whether each is planned first. */
export type QueueAfter = Readonly<{ model: string; effort: string; plan: boolean }>;

/** How a run's queueing went: how many tickets it queued, or the sentence that says why none was. */
export type AfterWriting = Readonly<{ queued: number } | { notQueued: string }>;
