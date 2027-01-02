import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { OverlapApi } from "./api.types.ts";

/** One question the board asks of a queue, with its name in the tables. */
export type Reader = Readonly<{ name: string; ask: (api: OverlapApi, queue: Queue) => unknown }>;

/** The queue as one shape has it. */
export type Shape = Readonly<{ name: string; of: (queue: Queue) => Queue }>;
