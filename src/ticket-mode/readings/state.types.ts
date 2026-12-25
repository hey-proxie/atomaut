// @ts-check
import type { Miss } from "./reading.types.ts";

/** What is kept of one period's reading: the period, how long a period lasts, and the targets it missed. */
export type SeenReading = Readonly<{ period: string; cadenceDays: number; misses: readonly Miss[] }>;

/** The last two periods seen of each reading, by its name, oldest first. */
export type ReadingsRecord = Readonly<Record<string, readonly SeenReading[]>>;

/** The two periods a signal is dated between: the earlier's and the later's, as `YYYY-MM-DD`. */
export type PeriodDates = Readonly<{ earlier: string; later: string }>;
