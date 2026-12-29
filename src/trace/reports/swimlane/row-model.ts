/**
 * Everything a row's swimlane is drawn from: the bars, the waits, the arrows, and the sessions with no lane.
 */
import type { TraceEvent } from "../../store.ts";
import type { waterfall } from "../../waterfall/waterfall.ts";
import { ciBars, compactionBars, orderBar, queueBars, reviewBars, turnBar } from "./bars.ts";
import { laneOf } from "./lanes.ts";
import type { Arrow, Bar, StartsAt, SwimlaneModel } from "./row-model.types.ts";
import { approvedDraftWaits, recordedWaits, reviewWaits } from "./waits.ts";

export const byTime = (a: StartsAt, b: StartsAt) => a.from - b.from;

export function collect(events: TraceEvent[], wf: ReturnType<typeof waterfall>, now: number): SwimlaneModel {
  const sorted = events.filter((event) => event.kind !== "gh_call").toSorted((a, b) => a.at - b.at);
  const wakes = sorted.filter((event) => event.kind === "wake");
  const orders = wakes.map((wake) => orderBar(wake, wf.repeats));
  const drawn = sorted.filter((event) => event.kind === "turn").map(turnBar);
  const turns = drawn.filter((bar) => bar !== null) as Bar[];
  const pulls = [...new Set(sorted.flatMap((event) => (event.source === "github" && typeof event.pr === "number" ? [event.pr] : [])))];
  const bars = [...orders, ...turns, ...ciBars(sorted, now, wf.repeats), ...queueBars(sorted, now, wf.repeats), ...reviewBars(sorted, wf.repeats), ...compactionBars(sorted, wf.repeats)];
  const waits = [...recordedWaits(sorted, now), ...approvedDraftWaits(sorted, wf), ...reviewWaits(wf, pulls)];
  return { bars, waits, arrows: arrowsOf(orders, turns, wakes), unlaned: unlanedTurnsOf(sorted) };
}

function unlanedTurnsOf(events: TraceEvent[]): Map<string, number> {
  const unlaned: Map<string, number> = new Map();
  const unlanedTurns = events.filter((event) => event.kind === "turn" && laneOf(event.session) === null);
  for (const turn of unlanedTurns) unlaned.set(turn.session, (unlaned.get(turn.session) ?? 0) + 1);
  return unlaned;
}

/**
 * The first turn of the session each order woke: the first turn ending at or after the delivery and before the session's next order. An order whose session has no lane, or that woke no turn, has no arrow.
 * @param orders the order bars, one per wake, in wake order
 * @param turns the turn bars of the row
 * @param wakes the wake events, in time order
 */
function arrowsOf(orders: Bar[], turns: Bar[], wakes: TraceEvent[]): Arrow[] {
  return orders.flatMap((order, index) => {
    const wake = wakes[index];
    const nextOrder = wakes.slice(index + 1).find((next) => next.session === wake.session);
    const woken = turns.filter((turn) => turn.lane === wake.session && turn.to >= wake.at && (nextOrder === undefined || turn.to < nextOrder.at)).toSorted((a, b) => a.to - b.to)[0];
    return woken ? { order, turn: woken } : [];
  });
}
