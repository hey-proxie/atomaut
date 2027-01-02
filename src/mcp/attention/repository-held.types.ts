import type { QueueRead } from "../board/board-reads.types.ts";

/** One hold on the queue read. */
export type Hold = NonNullable<QueueRead["repoHolds"]>[string];
