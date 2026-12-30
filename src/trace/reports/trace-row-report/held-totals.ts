/**
 * What the footer says of the whole store: from when each kind of actor's transcripts and the deferral spans are held, and the calls counted.
 */

import { countHeldCall, emptyCallTotals } from "../../shell-commands/gh-calls/call-totals.ts";
import type { TraceEvent } from "../../store.ts";
import { isoMinute,isoSeconds } from "../../trace-time.ts";
import type { DeferralsHeld,HeldTotals } from "./held-totals.types.ts";

/** The totals of an empty store. */
export const emptyHeldTotals = (): HeldTotals => ({ actorsSince: new Map(), deferrals: { spans: 0, earliest: Infinity }, calls: emptyCallTotals() });

/**
 * The totals of events already in hand.
 * @param events the events, each id once
 * @returns the totals
 */
export function heldTotalsOf(events: TraceEvent[]): HeldTotals {
  let totals = emptyHeldTotals();
  for (const event of events) totals = countHeld(totals, event);
  return totals;
}

/**
 * What the footer says of the whole store, with one more of its events counted.
 * @param totals the totals so far, whose maps are added to
 * @param event an event of the store
 * @returns the totals with it
 */
export function countHeld(totals: HeldTotals, event: TraceEvent): HeldTotals {
  if (isOfASession(event)) keepEarliest(totals.actorsSince, event);
  const deferrals = event.kind === "deferral" ? countDeferral(totals.deferrals, event) : totals.deferrals;
  return { actorsSince: totals.actorsSince, deferrals, calls: countHeldCall(totals.calls, event) };
}

const countDeferral = (held: DeferralsHeld, event: TraceEvent): DeferralsHeld => ({ spans: held.spans + 1, earliest: Math.min(held.earliest, event.startedAt ?? event.at) });

/**
 * From when the store holds deferral spans: the log is kept from the first tick that wrote it, so a wait before that is in no record.
 * @param deferrals the spans the store holds
 */
export function deferralHeldLine(deferrals: DeferralsHeld) {
  const { spans, earliest } = deferrals;
  if (spans === 0) return "DEFERRAL SPANS HELD: none in the store yet; a wait of this row's is NOT shown as absent, it is unrecorded (name it from the review event, the ledger's delivery and the seat's turns, and mark it inferred)";
  return `DEFERRAL SPANS HELD: ${spans} ended waits, the earliest started ${isoSeconds(earliest).slice(0, "YYYY-MM-DD HH:MM".length)}Z; a wait before the first tick that wrote the log is unrecorded, and one still open is not in it`;
}

/**
 * The earliest turn or wake the store holds, per kind of actor, over the whole store: an absence before it is "not read", never "nothing happened".
 * @param actorsSince the time of each kind's earliest event
 */
export function heldFrom(actorsSince: HeldTotals["actorsSince"]) {
  return [...actorsSince].toSorted(([, a], [, b]) => a - b).map(([kind, at]) => `  ${kind.padEnd(28)} held from ${isoMinute(at)}Z`);
}

function isOfASession({ source }: TraceEvent) {
  return !["github", "gh-ledger", "deferral-log"].includes(source);
}

function keepEarliest(first: Map<string, number>, event: TraceEvent) {
  const kind = kindOfActor(event);
  first.set(kind, Math.min(first.get(kind) ?? Infinity, event.at));
}

/**
 * The KIND of actor, for "since when do we hold its transcripts": a worker or reviewer per row is one kind.
 * @param event an event of a session
 */
function kindOfActor(event: TraceEvent) {
  const kind = /^(worker|reviewer)-/.test(event.session) ? event.session.split("-", 1)[0] : event.session.replace(/^unnamed:.*/, "unnamed (no order named it)").replace(/^codex:.*/, "other directory");
  return `${kind}${event.harness === "codex" ? " (codex)" : ""}`;
}
