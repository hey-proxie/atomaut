import type { QueueRead } from "../board/board-reads.types.ts";

/** A run that is held, with the run's name and the reason it is held. */
export type HeldRun = Readonly<{ run: string; reason: string }>;

/** What the short-run status is set up with: the free slots, the queue and the held runs. */
export type ShortRunsSetup = Readonly<{ freeSlots?: number; queue?: Partial<QueueRead>; held?: readonly HeldRun[] }>;
