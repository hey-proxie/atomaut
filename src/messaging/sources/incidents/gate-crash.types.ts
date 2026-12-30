/**
 * `failed` is the unit's own failed state and `failedAt` when it entered it; `lastRecordAt` is when a tick last COMPLETED (the record the tick writes at the
 *   end of `main()`), and `lastRunAt` when the unit last RAN, which a tick that died moves as well as one that finished
 */
export type GateUnitReading = { failed: boolean; failedAt?: number | string; lastRecordAt: number | string; lastRunAt: number | string };

/** A reason the gate is down, and the time that reason began. */
export type CrashReason = { at: number; why: string; };

/** The times and the limit that decide whether ticks are silent. */
export type SilentTicksQuery = { lastRecordAt: number; lastRunAt: number; now: number; staleAfter: number; };
