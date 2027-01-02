import type { OutOfQueuePull } from "../../ticket-mode/board-view/pull-requests/out-of-queue.types.ts";

/** A pull request by its address. */
export type PullAddress = Readonly<{ url: string }>;

/** The pull requests of a finished run found approved and not merging: those stuck, and those only out of the merge queue. */
export type FoundPulls = Readonly<{ stuck: readonly PullAddress[]; outOfQueue: readonly OutOfQueuePull[] }>;
