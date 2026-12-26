/** `at` is when the review was posted, or the head held. `unnamed` is a review with no `Send-back:` line, counted as code. */
export type SendBack = Readonly<{ at: number; url: string; head: string; kind: "code" | "paperwork" | "held"; unnamed?: true }>;

/** The counts of one window. `unnamed` is part of `code`, and `held` is beside the send-backs, not one of them. */
export type SendBackCounts = Readonly<{ code: number; paperwork: number; unnamed: number; held: number }>;
