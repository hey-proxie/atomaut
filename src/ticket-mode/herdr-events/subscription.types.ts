import type { LogWriter, Unsubscribe } from "./index.types.ts";

/** What a subscription says: something changed, or it is back after a drop and what happened meanwhile is not known. */
export type Hear = Readonly<{ changed: () => void; reconnected: () => void }>;

/** Starts a subscription that tells `hear`, and answers what stops it. */
export type HerdrEvents = (hear: Hear) => Unsubscribe;

/** How long a dropped subscription waits before it connects again, doubled up to `maxRetryMs`, and how long a connection lasts before the wait starts over. */
export type Timing = Readonly<{ retryMs: number; maxRetryMs: number; settledMs: number }>;

/** The time in milliseconds, as `Date.now` gives it. */
export type Clock = () => number;

/** How one subscription to the herdr at `path` is made and told of. */
export type SubscriptionSettings = Readonly<{ path: string; log: LogWriter; timing?: Timing; now?: Clock }>;
