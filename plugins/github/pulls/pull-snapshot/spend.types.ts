import type { PullSnapshots } from "../pull-snapshot.types.ts";

/** One second of an hour a test plays. */
export type Second = Readonly<{ snapshots: PullSnapshots; eventEvery: number; at: number }>;

/** What one query cost, and when it was made (ms). */
export type Spent = Readonly<{ at: number; points: number }>;

/** A query's answer, as far as its spend is read. */
export type QueryAnswer = { data?: { rateLimit?: Record<string, unknown> } };

/** What one answer's `rateLimit` field says: what the query cost, what is left of the allowance, its size, and when it returns (ms). */
export type SpendReading = Readonly<{ cost: number; remaining: number; limit: number; resetsAt: number }>;

/** The spend of the snapshot reads: each answer is noted, and `isTight` says that the list and the events must slow down. */
export type Spend = Readonly<{ note: (answer: string, isList: boolean) => void; isTight: () => boolean }>;
