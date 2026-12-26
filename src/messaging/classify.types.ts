
export type Reading = { remaining: string; explicit: boolean; fillers: number };

/** What the classifier says of a message: forward it, or drop, withhold or refuse it with the reason and the reply. */
export type ClassifyResult = { verdict: "forward"; } | { verdict: "drop" | "withhold" | "refuse"; reason: string; reply: string; };

/** The value read after a key, whether the key said so explicitly, and the value itself (null when there is none). */
export type ValueReading = { explicit: boolean; value: string | null; };
