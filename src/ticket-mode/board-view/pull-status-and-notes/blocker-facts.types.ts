/** A blocker its own ticket marked broken: its key, the reason, and whether a person decided it. */
export type BrokenBlock = Readonly<{ key: string; reason: string; by?: "decision" | "step" }>;
