// @ts-check
import type { PoolContext } from "../../pool/pool-context.ts";

/** The time a sweep notes for a ticket, and the map it is kept in. */
export type TimeNote = Readonly<{ times: WeakMap<PoolContext, Map<string, number>>; context: PoolContext; key: string; now: number }>;
