import type { conflictMetrics } from "../board/board-data.ts";

/** The conflict metrics of the record, as the board reads them. */
export type Conflict = ReturnType<typeof conflictMetrics>;

/** The fleet-hours total as recorded: its status, the run it was computed from, and who measured it. */
export type FleetReading = { status?: string; note?: string; total: string | number; run?: string; runFinishedAt?: string; reportedBy?: string; at?: string; method?: string };

/** The lifetime of the merged pull requests in the conflict metrics. */
export type Lifetime = Conflict["lifetimeMinutes"];
