import type { PullState } from "../../plugins/contracts/tracker-records.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/** What a finished run of `key` holds: the pull requests it opened and the states the tracker reads them in. */
export type FinishedRun = Readonly<{ key: string; pulls: readonly number[]; states?: Readonly<Record<number, PullState>>; finishedAt?: number; kind?: "ready-pr" | "needs-human" }>;

/** The queue's store as a test reads it: the queue as it stands. */
export type QueueStoreReader = Readonly<{ get: () => Queue }>;
