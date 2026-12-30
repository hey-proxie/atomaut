/**
 * The types of `call-totals.ts`.
 */

/** What some calls add up to: how many, on which pool, and the points read or taken as a floor. */
export type CallSummary = { calls: number; graphql: number; core: number; other: number; points: number; read: number; floorCalls: number; inferredPool: number; };

/** What the footer keeps of every call the store holds: counts, and no call. */
export type CallTotals = { all: number; script: number; noTurn: number; unkeyed: CallSummary; callers: Map<string, CallSummary>; accountsSince: Map<string, number>; };
