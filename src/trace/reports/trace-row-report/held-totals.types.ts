/**
 * The types of `held-totals.ts`.
 */

import type { CallTotals } from "../../shell-commands/gh-calls/call-totals.types.ts";

/** The deferral spans the store holds: how many, and when the earliest started. */
export type DeferralsHeld = { spans: number; earliest: number; };

/** What the footer says of the whole store, as totals: no event of it is kept. */
export type HeldTotals = { actorsSince: Map<string, number>; deferrals: DeferralsHeld; calls: CallTotals; };
