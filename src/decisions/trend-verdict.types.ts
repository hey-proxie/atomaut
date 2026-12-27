/** Which way a number moved against the earlier one, or why the two cannot be compared. */
export type Verdict = "better" | "worse" | "same" | "no baseline" | "unknown";

/** What a verdict compares: the number's id, which way is better, its earlier reading as read, and the current number, or null when it was not read. */
export type VerdictInput = { better: "lower" | "higher"; previous: { status: string; numbers?: Record<string, number | null>; }; id: string; current: number | null; };
