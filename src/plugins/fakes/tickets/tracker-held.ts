/**
 * The fake tracker's record of the tickets it holds: the held ticket and its lookup, the open test, and the pure updates a write makes to a held ticket.
 * The fake's reads, writes and setup all work over it, so it imports none of them.
 */
import type { Completion, Held, Tickets } from "./tracker-held.types.ts";

const FINISHED = new Set(["completed", "canceled"]);
/** The time the fake gives a ticket nobody has edited. */
export const EPOCH = "2026-01-01T00:00:00.000Z";

export const heldOf = (held: Tickets, key: string): Held => {
  const entry = held.get(key);
  if (entry === undefined) throw new RangeError(`fake tracker: no ticket ${JSON.stringify(key)}`);
  return entry;
};

export const isOpen = ({ statusType }: Held): boolean => !FINISHED.has(statusType);

/** The fields of `entry` once in `status`, of `statusType`. PURE. */
export const withStatus = (entry: Held, status: string, statusType: string): Partial<Held> => ({ ticket: { ...entry.ticket, status, statusType }, statusType });

/** The fields of `entry` once completed as `by`, remembering the state it left, as the tracker's history does. PURE. */
export const completedBy = (entry: Held, by: Completion["by"]): Partial<Held> => ({ completion: { by, from: entry.ticket.status, fromType: entry.statusType }, ...withStatus(entry, "Done", "completed") });
