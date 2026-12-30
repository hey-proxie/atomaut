import type { QueueRead } from "../board/board-reads.types.ts";

/** Which finished runs a `board_status` detail lists: none, or one page of them. */
export type FinishedAsk = Readonly<{ finished: boolean; page: number }>;

/** The queue as `board_status`'s detail lists it, with what `finishedRuns` says of the finished ones. */
export type QueueDetail = Readonly<{ queue: QueueRead; finishedRuns: Readonly<Record<string, unknown>> }>;
