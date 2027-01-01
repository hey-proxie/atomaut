/** One use of the holdout set. */
export type HoldoutUse = Readonly<{ at: string; hypothesis: string; cases: readonly string[]; baseline: string; candidate: string; mode: "simulated" | "live" }>;
