import type { LeaseBook } from "./lease-book.ts";
import type { Queue } from "./queue.ts";

/** What the list of those who wait is made from: the queue, the leases and the clock. */
export type Listing = Readonly<{ queue: Queue; book: LeaseBook; now: () => number }>;
