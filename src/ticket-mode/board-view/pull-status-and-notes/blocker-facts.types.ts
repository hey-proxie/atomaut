/** A blocker its own ticket marked broken: its key, the reason, and what broke it when it was not the planner. */
export type BrokenBlock = Readonly<{ key: string; reason: string; by?: "decision" | "step" | "deadline" | "pullRequest" }>;
