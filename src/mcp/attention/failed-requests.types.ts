import type { QueueRead } from "../board/board-reads.types.ts";

/** A new-ticket request the board keeps, as its queue lists it. */
export type ListedRun = NonNullable<QueueRead["writers"]>[number];

/** A request that failed for good, with the failure it ended with. */
export type FailedRun = ListedRun & Readonly<{ failure: string }>;
