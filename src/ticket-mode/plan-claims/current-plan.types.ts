/** A plan file that may be a ticket's current plan: its path, its text and when the file was written. */
export type PlanCandidate = Readonly<{ path: string; text: string; writtenAt: number }>;

/** What `current-plan.ts` orders a candidate by. `stampedAt` is the stamp's time, 0 when it has none. */
export type RankedPlan = Readonly<{ path: string; isStamped: boolean; stampedAt: number; writtenAt: number }>;
