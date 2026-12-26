import type { HealthRead, QueueRead } from "../board/board-reads.types.ts";

/** What the reason is read from: the queue the run is on, the health read (null when it could not be read) and how many slots are free. */
export type QueuedReads = Readonly<{ queue: QueueRead; health: HealthRead | null; free: number }>;
