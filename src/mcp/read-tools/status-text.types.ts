import type { HostRead } from "../../ticket-mode/board-routes/host-route.types.ts";
import type { RunFigures } from "../../ticket-mode/instance-health/health-figures.types.ts";
import type { BoardSignal } from "../../ticket-mode/board-signals/store.ts";
import type { ConfigRead, HealthRead, QueueRead } from "../board/board-reads.types.ts";

/** What `board_status` read: the queue, and each other read or null with why it failed. */
export type StatusReads = Readonly<{ queue: QueueRead; config: ConfigRead | null; health: HealthRead | null; healthFailure: string | null; host: HostRead | null; hostFailure: string | null; signals: readonly BoardSignal[] | null }>;

/** The figures the summary lines are made from: the reads, the live and free slots, the queued runs, the run figures and the clock. */
export type SummaryFigures = Readonly<{ reads: StatusReads; live: number; free: number; queued: number; runs: RunFigures | undefined; now: number }>;

/** The figures the detail lines are made from: the reads, the queued runs and the clock. */
export type DetailFigures = Readonly<{ reads: StatusReads; queued: number; now: number }>;

/** What the slot lines are made from beside the queue: the free slots and what `/api/config` answered. */
export type SlotFigures = Readonly<{ free: number; config: StatusReads["config"] }>;

/** What a test gives `statusText` beside the queue: the health read and the `/api/config` answer. */
export type Answers = Readonly<{ health?: HealthRead; read?: ConfigRead }>;
