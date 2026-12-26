/** A refused stop's words: what the refusal asks, and the words the count limit uses when the stop is let through. */
export type RefusedStop = Readonly<{ ask: string; stuck: string }>;
