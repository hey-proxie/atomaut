/** A pull request or row the hold-lift reads are made over: its state, its labels, and when it was resolved and last changed. */
export type Fact = { state: "open" | "closed" | "merged"; labels: string[]; resolvedAt: number | null; changedAt: number | null };

/** The audit a board-truth post is made from, as the test receives it. */
export type PostedAudit = { audit: unknown };
