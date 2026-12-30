import type { DeskSeams } from "../desk.types.ts";
import type { LeaseBook } from "./lease-book.ts";
import type { Queue } from "./queue.ts";

/** What the cores owed are worked out from: what the desk reads, the leases and those who wait. */
export type OwedParts = Readonly<{ seams: DeskSeams; book: LeaseBook; queue: Queue }>;
