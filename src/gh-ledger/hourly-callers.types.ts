import type { LedgerScope } from "./index.types.ts";

/**
 * `caller` is the script that made the calls; it is absent on a row written before the rollup kept one, whose calls have no caller to name.
 * `moved` is what the pool's own counter moved over the readings in this row, so an hour trimmed out of the ledger is read as the counter saw it and not as its floor. It is absent on a row written before it was kept, and on one no counter reading closed a movement in.
 */
export type HourRow = {hour: string, account: string, resource: string, calls: number, read: number, floor: number, caller?: string, moved?: number};

/** One caller's calls in one hour, with the points they read and their floor. */
export type CallerReading = { caller: string; calls: number; read: number; floor: number };

/** The callers of one UTC hour, the busiest first. */
export type HourCallers = { hour: string; callers: CallerReading[] };

/** One caller's calls in one UTC hour, keyed by the hour and the caller. */
export type CallerTotal = { hour: string; caller: string; calls: number; read: number; floor: number };

/** One UTC hour's calls, the points they read, their floor, and what the pool's counter moved when a reading closed it. */
export type HourTotal = { hour: string; calls: number; read: number; floor: number; moved?: number; };

/** The options of `perHourCallers`: which account and resource to keep, and how many callers to keep for each hour. */
export type PerHourCallersOptions = LedgerScope & { limit?: number; };
