/** A line the board logged, and when. */
export type Said = Readonly<{ line: string; at: number }>;

/** An outage as a test plays it: how long GitHub answers nothing, and how often the board sweeps meanwhile (ms). */
export type Plan = Readonly<{ lasting: number; every: number; breakerFailures?: number }>;

/** A read a test fails once more, as often as it is called. */
export type Seen = () => void;
