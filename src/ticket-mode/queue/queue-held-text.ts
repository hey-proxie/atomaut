// @ts-check
import { replace, type Queue } from "./queue-entries-and-outcomes.ts";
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
    return { ...entry, ticket: { ...entry.ticket, description, ...(updatedAt ? { updatedAt } : {}) } };
  });
}

/** Whether the time `read` is before the time `held`, both ISO; false when either is missing. PURE. */
export const isOlder = (read: string | null | undefined, held: string | undefined): boolean => !!read && !!held && Date.parse(read) < Date.parse(held);
