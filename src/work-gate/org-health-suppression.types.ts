import type { LogLine } from "../org-health/index.types.ts";

/** How one `org-health` class is treated: a `page` wakes the CEO, a `digest` rides a digest and wakes it only when its churn passes `bound`. */
export type ClassRule = { severity: "page"; } | { severity: "digest"; bound: number; };

/** One order that was held back this tick: its class, its key, how many ticks in a row it was held, and why. */
export type Suppression = { at: number, class: string, key: string, count: number, why: string };

/** A held class and key that is waiting to ride the next digest: its class, key, count and the last time it was held. */
export type Pending = { class: string, key: string, count: number, lastAt: number };

/** The state the suppression keeps between ticks. */
export type State = { delivered: Record<string, number>, counts: Record<string, number>, seen: Record<string, Record<string, number>>, crossed: Record<string, boolean>,
           pending: Record<string, Pending>, digestRodeAt: number | null };

/** The class and the key of an `org-health` order's causeKey. */
export type OrderIdentity = { class: string; key: string; };

/** The three state entries of the suppression: the state file, the suppression log and the digest file. */
export type SuppressionPaths = { state: string; log: string; digest: string; };

/** The seams of `quietOrgHealth`: the clock, the state directory, the log and the environment, each defaulted. */
export type QuietOrgHealthSeams = { now?: number; dir?: string; log?: LogLine; env?: Record<string, string | undefined>; };

/** What one tick suppressed, the digest it rode if any, and the time. */
export type PersistOptions = { suppressed: Suppression[]; digest: string | null; now: number; };

/** The log the digest points to. */
export type DigestWhere = { log: string; };

/** The seams of `ridingDigest`: the state the tick leaves, the orders it delivers, the time and the log the digest points to. */
export type RidingDigestSeams = { state: State; orders: any[]; now: number; where: DigestWhere; };

/** The orders after a digest rode, the digest text that rode (or `null`), and the state the ride leaves. */
export type RiddenOrders = { orders: any[]; digest: string | null; state: State; };

/** What `applySuppression` delivered and suppressed, and the state the tick leaves. */
export type SuppressionDecision = { delivered: any[]; suppressed: Suppression[]; state: State; };

/** The seams of `suppressOrder`: the order's identity, the time, the state, why it was held, and the list it is added to. */
export type SuppressOrderSeams = { id: OrderIdentity; now: number; state: State; why: string; suppressed: Suppression[]; };

/** The seams of `deliverOrder`: the order's identity, the time, the state, and the list the order is delivered to. */
export type DeliverOrderSeams = { order: any; id: OrderIdentity; now: number; state: State; delivered: any[]; };

/** The seams of `sighted`: the state to change, the class and the key seen, and the time. */
export type SightedSeams = { state: State; cls: string; key: string; now: number; };

/** The verdict for one order and the state it leaves: `deliver`, or the reason it is held. */
export type DecisionResult = { verdict: "deliver" | { why: string; }; state: State; };

/** The seams of `decideDigest`: the state, the class, the time and the churn bound of the class. */
export type DecideDigestSeams = { state: State; cls: string; now: number; bound: number; };

/** The seams of `readState`'s failed read: the error, the path and the log. */
export type UnreadStateSeams = { err: unknown; path: string; log: LogLine; };
