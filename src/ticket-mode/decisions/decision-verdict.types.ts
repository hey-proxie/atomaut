/** The pull requests the watch recorded at their heads, by URL: the head, whether it is approved, and the review it holds there. */
export type RecordedPulls = Record<string, { head: string; approved: boolean; review?: "approved" | "none" | "changes-requested" }>;
