/** The options of a failed entry the retirement tests make: its attempts, how long before the first sweep it ended, and the release it failed in. */
export type FailedEntryOptions = Readonly<{ attempts?: number; ago?: number; release?: string }>;
