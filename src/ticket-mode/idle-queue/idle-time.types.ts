/** What a run was doing: waiting in the queue, or holding a slot. */
export type Phase = "queued" | "running";

/** A stretch a run spent in one phase. */
export type Stretch = Readonly<{ phase: Phase; from: number; to: number }>;

/** A stretch of time. */
export type Span = Readonly<{ from: number; to: number }>;

/** The stretches of a run's log read so far, and the one the log has not closed. */
export type Walk = Readonly<{ closed: readonly Stretch[]; open: Readonly<{ phase: Phase; from: number }> | null }>;

/** One UTC day of a count: its date, its minutes of idle time, or null when the log begins after it, and whether it has not ended yet. */
export type IdleDay = Readonly<{ date: string; minutes: number | null; isSoFar: boolean }>;
