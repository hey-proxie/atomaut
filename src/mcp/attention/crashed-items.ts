/** The items for crashed runs whose ticket is not done. */
import { waitsOn } from "../../ticket-mode/board-view/pull-status-and-notes/status-and-holds.ts";
import { declaredWaiters } from "../../ticket-mode/board-view/run-view/card-note.ts";
import type { ViewEntry } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import { crashedHoldsNote, crashedRunOf } from "../../ticket-mode/board-view/waits/crashed-blockers.ts";
import type { AttentionItem } from "../needs-attention.types.ts";

const ENDED_TICKET: ReadonlySet<string> = new Set(["completed", "canceled", "duplicate"]);

/**
 * Each run that crashed and whose ticket is not done, with no run of its ticket at work, and the tickets that wait on it, in `crashedHoldsNote`'s words. PURE.
 * @param entries the view entries of the board's queue
 * @param now the current time in ms
 */
export function crashedItems(entries: readonly ViewEntry[], now: number): AttentionItem[] {
  const crashed = entries.filter((entry) => entry.outcome?.kind === "crashed" && !ENDED_TICKET.has(entry.trackerState ?? "") && crashedRunOf(entry.ticket.key, entries) === entry);
  return crashed.map((entry) => {
    const key = entry.ticket.key;
    const queued = entries.filter((other) => other.phase === "queued" && waitsOn(other, entries).some((blocker) => blocker.key === key)).map((other) => other.ticket.key);
    const held = crashedHoldsNote(entry, [...new Set([...queued, ...declaredWaiters(key, entries)])], now);
    const reason = held ?? `${key} crashed${entry.outcome?.reason ? `: ${entry.outcome.reason}` : ""}`;
    return { kind: "crashed", key, reason, since: entry.finishedAt ?? null, act: `retry(key: "${key}")` };
  });
}
