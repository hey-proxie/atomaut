/** One seat's backlog of authored orders: how many wait, how long the oldest has waited, how many are stale, and how many declare a decision. */
export type SessionBacklog = { session: string; waiting: number; oldestMs: number; stale: number; decisions?: number };
