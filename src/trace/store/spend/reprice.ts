/**
 * The store's events priced as `PRICES` stands now.
 */
import { costOf } from "../../../ticket-mode/outcomes/prices.ts";
import type { TraceEvent } from "../event-types.ts";

/**
 * The events with every turn's `costUsd` REPRICED from `PRICES` as it stands now, never read off the line it was stored on: the store is append-only and a transcript that has not
 * changed is not read again, so a price added after ingest (a11ign/a11ign#3582) would otherwise never reach the turns stored before it (#3638: 147,675 turns kept `null`).
 * A model with no price stays `null`. A turn with no `tokens` has nothing to price from and is left as stored, and any event that is not a turn or a measured compaction is returned as it came.
 * @param events the stored events, in the order the store holds them
 */
export function repriceEvents(events: TraceEvent[]): TraceEvent[] {
  return events.map((event) => {
    if (event.kind !== "turn" && event.kind !== "compaction") return event;
    if (!event.tokens) return event;
    const costUsd = costOf(event.model, event.tokens) ?? undefined;
    return costUsd === event.costUsd ? event : { ...event, costUsd };
  });
}
