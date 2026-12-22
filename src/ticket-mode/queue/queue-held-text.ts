// @ts-check
// module: a run's copy of its ticket's description, moved on when the ticket was read anew (A11-250, HEY-207) -- PURE
//
// A RUN KEEPS ITS TICKET'S DESCRIPTION, and the reviewer's brief reads the ticket's decisions from it (`briefOf`). Every read of the ticket the board acts on moves this copy with it, so no reviewer is briefed
// with an older text than its worker. It changes nothing else: the run is not briefed against the new text, and it is not marked stale.
import { replace, type Queue } from "./queue-entries-and-outcomes.ts";

/**
 * Record the `description` of `read` as the text of ticket `key` in the copy its run holds on `queue`, with when the tracker last changed the ticket. A key not on the queue, or a description the run already holds, changes
 * nothing: the tracker moves `updatedAt` on every state move the board makes, so it moves only with the text. A `read` that does not say when keeps the one held, and one older than the one held is a lagging answer that is not taken.
 */
export function ticketTextRead(queue: Queue, key: string, read: Readonly<{ description: string; updatedAt?: string | null }>): Queue {
  const { description, updatedAt } = read;
  return replace(queue, key, (entry) => {
    if (entry.ticket.description === description || isOlder(updatedAt, entry.ticket.updatedAt)) return entry;
    return { ...entry, ticket: { ...entry.ticket, description, ...(updatedAt ? { updatedAt } : {}) } };
  });
}

/** Whether the time `read` is before the time `held`, both ISO; false when either is missing. PURE. */
const isOlder = (read: string | null | undefined, held: string | undefined): boolean => !!read && !!held && Date.parse(read) < Date.parse(held);
