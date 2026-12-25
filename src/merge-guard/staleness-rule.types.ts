/** A check run's completion time, the only fact the staleness rule reads (null while it still runs). */
export type CompletedRun = { completedAt: string | null; };
