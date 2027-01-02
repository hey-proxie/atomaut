// @ts-check
import { changeApartFromRecords } from "../../decisions/board-records.ts";
import { isAskingForWork } from "../../decisions/decisions-change.ts";
import { type Entry, type Queue, replace } from "../queue-entries-and-outcomes.ts";
import { scopeWithDecisions } from "../rounds/round-scope.ts";
import type { TicketTextRead } from "./queue-held-text.types.ts";

/**
 * Record the `description` of `read` as the text of ticket `key` in the copy its run holds on `queue`, with when the tracker last changed the ticket. A key not on the queue, or a description the run already holds, changes
 * nothing: the tracker moves `updatedAt` on every state move the board makes, so it moves only with the text. A `read` that does not say when keeps the one held, and one older than the one held is a lagging answer that is not taken.
 * A run keeps its ticket's description, from which the reviewer's brief reads the decisions (`briefOf`), so every read the board acts on moves this copy: no reviewer is briefed with an older text than its worker. The run is not briefed against the new text, and it is not marked stale.
 * @param queue the queue whose run copies are updated
 * @param key the ticket's key
 * @param read the ticket as the tracker answered: its description and when it last changed
 */
export function ticketTextRead(queue: Queue, key: string, read: TicketTextRead): Queue {
  const { description, updatedAt } = read;
  return replace(queue, key, (entry) => {
    if (entry.ticket.description === description || isOlder(updatedAt, entry.ticket.updatedAt)) return entry;
    return widenedByRead({ ...entry, ticket: { ...entry.ticket, description, ...(updatedAt && { updatedAt }) } }, entry.ticket.description);
  });
}

/** The run `entry`, whose ticket has just been read anew over the text `before`: a round that is queued or running also holds the pull requests the Decisions added since name, or all of them when they name none (HEY-694). PURE. */
function widenedByRead(entry: Entry, before: string | undefined): Entry {
  if (entry.phase === "finished" || entry.roundScope === undefined) return entry;
  const change = changeApartFromRecords(before, entry.ticket.description, entry.boardRecords);
  return isAskingForWork(change) ? scopeWithDecisions(entry, change.added.join("\n")) : entry;
}

/** Whether the time `read` is before the time `held`, both ISO; false when either is missing. PURE. */
export const isOlder = (read: string | null, held: string | undefined): boolean => !!read && !!held && Date.parse(read) < Date.parse(held);
