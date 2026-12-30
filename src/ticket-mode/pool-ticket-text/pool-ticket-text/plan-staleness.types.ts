import type { ReplanMove } from "../../board-view/file-holds/moved-paths.types.ts";

/** Why a queued run's plan is written again. */
export type StaleReason = "description" | "findings" | "moved";

/** What a plan's staleness is judged by besides the ticket: the board's own Decisions entries, and the moves of the paths the plan claims. */
export type Staleness = Readonly<{ records: readonly string[]; moved: readonly ReplanMove[] }>;
