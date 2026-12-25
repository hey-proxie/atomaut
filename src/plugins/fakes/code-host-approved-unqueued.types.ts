/** A merged pull request in a merged window, as a test reads it: its number, merge time, reviews and queue times. */
export type MergedWindowNode = { number: number; mergedAt: string; reviews: unknown[]; queuedAt: string[] };
