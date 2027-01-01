import type { WaitingAsk } from "../index.types.ts";
import type { LeaseBook } from "./lease-book.ts";
import type { Queue } from "./queue.ts";

/** What the list of those who wait is made from: the queue, the leases and the clock. */
/** Why an ask waits: the reason, the cores free when it is short of them, whether it is short of memory, and who holds the most cores. */
export type Why = Pick<WaitingAsk, "reason" | "freeJobs" | "shortOfMemory" | "holder">;

export type Listing = Readonly<{ queue: Queue; book: LeaseBook; now: () => number }>;
