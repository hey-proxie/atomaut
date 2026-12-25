/** A hold at one head: each miss, and since when (ms). */
export type Hold = Readonly<{ misses: readonly string[]; since: number }>;

/** The causes that wait on a person besides the hold, joined, and the act that answers them; `causes` is null for none. */
export type Others = Readonly<{ causes: string | null; act: string }>;

/** What `holdProblem` reads: the hold at the head, what else waits on a person, and the time. */
export type HoldReading = Readonly<{ hold: Hold; others: Others; now: number }>;
