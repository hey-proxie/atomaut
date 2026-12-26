import type { HealthRead, QueueRead } from "../board/board-reads.types.ts";
import type { HostRead } from "../../ticket-mode/board-routes/host-route.types.ts";

/** What a short run's wait is read against: the queue, the slots free, why the host read says it does not fit when it does, and the words for a run that waits with a slot free. */
export type WaitReading = Readonly<{ queue: QueueRead; free: number; hostWait?: string; whenFree: string }>;

/** The board's health and host reads, as the short-run lines take them. */
export type ShortRunReads = Readonly<{ health: HealthRead | null; host: HostRead | null }>;
