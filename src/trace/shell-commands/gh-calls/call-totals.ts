/**
 * What a set of calls adds up to: how many, on which pool, their points, and the totals of the calls the store holds.
 */

import type { TraceEvent } from "../../store.ts";
import type { CallSummary, CallTotals } from "./call-totals.types.ts";

/**
 * A call's GraphQL points: what its response carried, else ONE for a call known (`graphql`) or inferred (`graphql?`) to spend that pool: the floor `../../gh-ledger.ts` reads it with
 * @param call the call's record
 */
const pointsOf = (call: TraceEvent) => call.cost ?? (call.resource?.startsWith("graphql") ? 1 : 0);

const NO_CALLS: CallSummary = { calls: 0, graphql: 0, core: 0, other: 0, points: 0, read: 0, floorCalls: 0, inferredPool: 0 };

/**
 * The calls' own account of themselves: how many, which pool, and how many points were READ from a response against how many are the floor of one per call whose response carried none.
 * @param calls the calls to count
 */
export function summarize(calls: TraceEvent[]): CallSummary {
  let summary = NO_CALLS;
  for (const call of calls) summary = addCall(summary, call);
  return summary;
}

/** `summary` with `call` counted in it. */
function addCall(summary: CallSummary, call: TraceEvent): CallSummary {
  const counted = { ...summary, calls: summary.calls + 1 };
  if (call.resource?.startsWith("graphql")) return addGraphqlCall(counted, call);
  if (call.resource === "core") return { ...counted, core: counted.core + 1 };
  return { ...counted, other: counted.other + 1 };
}

function addGraphqlCall(summary: CallSummary, call: TraceEvent): CallSummary {
  return { ...summary, graphql: summary.graphql + 1, points: summary.points + pointsOf(call), read: summary.read + (call.cost ?? 0),
    floorCalls: summary.floorCalls + Number(call.cost === undefined), inferredPool: summary.inferredPool + Number(call.resource === "graphql?") };
}

/** The totals of no call. */
export const emptyCallTotals = (): CallTotals => ({ all: 0, script: 0, noTurn: 0, unkeyed: NO_CALLS, callers: new Map(), accountsSince: new Map() });

/**
 * The totals of the store's calls with one more event counted; any other kind of event is left out.
 * @param totals the totals so far, whose maps are added to
 * @param event an event of the store
 * @returns the totals with it
 */
export function countHeldCall(totals: CallTotals, event: TraceEvent): CallTotals {
  if (event.kind !== "gh_call") return totals;
  const account = event.account ?? "?";
  totals.accountsSince.set(account, Math.min(totals.accountsSince.get(account) ?? Infinity, event.at));
  const counted = { ...totals, all: totals.all + 1 };
  return event.keyedBy === "none" ? countUnkeyed(counted, event) : counted;
}

function countUnkeyed(totals: CallTotals, call: TraceEvent): CallTotals {
  const caller = `${call.account} ${call.script}`;
  totals.callers.set(caller, addCall(totals.callers.get(caller) ?? NO_CALLS, call));
  return { ...totals, unkeyed: addCall(totals.unkeyed, call), script: totals.script + Number(call.unkeyed === "script"), noTurn: totals.noTurn + Number(call.unkeyed === "no-turn") };
}
