// @ts-check
/** module: what a refused Start anyway says holds the run, and the call that ends a ticket wait (HEY-557) */
import { waitsOn } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { waitNote } from "../../board-view/pull-status-and-notes/waits-text.ts";
import type { ViewBlocker } from "../../board-view/view-types-and-filters.ts";
import { isStoppedFor } from "../../board-view/waits-on.ts";
import type { Entry } from "../queue-entries-and-outcomes.ts";
import type { RefusalFacts } from "./start-anyway-refusal.types.ts";
import { unlinkCall } from "./unlink-call.ts";

/**
 * Why the queued run `entry` is not started past an overlap when no overlap holds it, or it is not the only thing that does: each ticket that holds it with the call that ends the wait, else the card's own wait line, else that nothing holds it. PURE.
 * @param entry the queued run
 * @param entries the runs of the queue
 * @param facts whether an overlap holds it too, and whether the tracker can remove a relation
 */
export function startAnywayRefusal(entry: Entry, entries: readonly Entry[], facts: RefusalFacts): string {
  const { key } = entry.ticket;
  const blockers = waitsOn(entry, entries);
  const lead = `${key} is not held by an overlap${facts.isOverlapped ? " alone" : ""}`;
  if (blockers.length > 0) return `${lead}: ${blockers.map((blocker) => ticketHold(entry, blocker, facts)).join("; ")}`;
  const note = waitNote(entry, entries);
  return note === null ? `nothing overlaps ${key} now, so there is no overlap to start past` : `nothing overlaps ${key} now; ${note}`;
}

/** How `blocker` holds the run `entry`, and the call that ends it, which a tracker with no `canUnlink` lacks. PURE. */
function ticketHold(entry: Entry, blocker: ViewBlocker, { canUnlink }: RefusalFacts): string {
  const how = isStoppedFor(entry, blocker) ? `its worker waits on ${blocker.key}, ${untilOver(entry, blocker.key)}` : `${blocker.key} blocks it in the tracker`;
  const remove = canUnlink ? unlinkCall(blocker.key, entry.ticket.key) : "remove the relation in the tracker itself, since the board cannot with this tracker";
  return `${how}. To end the wait now: ${remove}`;
}

/** Until when a stopped run's wait on ticket `key` lasts, read from its `stoppedForBlocker`. PURE. */
function untilOver({ stoppedForBlocker }: Entry, key: string): string {
  const awaited = stoppedForBlocker?.pullWaits?.[key]?.until;
  const over = awaited === undefined ? "it is done" : `it ${awaited === "opened" ? "opens" : "merges"} a pull request`;
  const until = stoppedForBlocker?.until;
  return until === undefined ? `until ${over}` : `until ${over} or ${new Date(until).toISOString().slice(0, 16)}Z passes`;
}
