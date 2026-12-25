/** A wait that started at `at` (ms), and ends at `until` (ms) when it has an end. */
export type TimedWait = Readonly<{ at: number; until?: number }>;

/** A wait note whose start, or whose end, may be unknown. */
export type PartlyTimedWait = Readonly<{ at?: number; until?: number }>;
