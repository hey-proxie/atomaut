/**
 * The fake tracker's record of the tickets it holds: the held ticket and its lookup, the open test, and the pure updates a write makes to a held ticket.
 * The fake's reads, writes and setup all work over it, so it imports none of them.
 */
import { type LinkKind, type PullState, type Ticket, type TicketComment } from "../contracts/tracker.ts";

/** A relation `link` recorded (contract 1.10): from the ticket it was asked on, to the other, of a kind. */
export type FakeRelation = Readonly<{ key: string; other: string; kind: LinkKind }>;

/** Who moved a ticket into its completed state, and the state it left (A11-178): what the fake's `undoAutomaticCompletion` reads, as the tracker's history is read. */
export type Completion = { by: "integration" | "person"; from: string; fromType: string };

/** A ticket as the fake holds it: the board's ticket, with the state type the tracker would name and the relations the fake records. */
export type Held = {
  ticket: Ticket; statusType: string; blockedBy: string[]; pulls: Record<string, PullState>; titles: Record<string, string>; files: { name: string; text: string }[]; discussion: TicketComment[]; claimant?: string; completion?: Completion;
  /** Whether `archive` archived it (contract 1.11): it leaves the count, and is still read by key. */
  archived?: boolean;
  /** When it closed (ms), as `closeAt` set it. A ticket closed otherwise closed at the fake's epoch. */
  closedAt?: number;
};
export type Tickets = Map<string, Held>;

const FINISHED = ["completed", "canceled"];
/** The time the fake gives a ticket nobody has edited. */
export const EPOCH = "2026-01-01T00:00:00.000Z";

export const heldOf = (held: Tickets, key: string): Held => {
  const entry = held.get(key);
  if (entry === undefined) throw new RangeError(`fake tracker: no ticket ${JSON.stringify(key)}`);
  return entry;
};

export const isOpen = ({ statusType }: Held): boolean => !FINISHED.includes(statusType);

/** The fields of `entry` once in `status`, of `statusType`. PURE. */
export const withStatus = (entry: Held, status: string, statusType: string): Partial<Held> => ({ ticket: { ...entry.ticket, status, statusType }, statusType });

/** The fields of `entry` once completed as `by`, remembering the state it left, as the tracker's history does. PURE. */
export const completedBy = (entry: Held, by: Completion["by"]): Partial<Held> => ({ completion: { by, from: entry.ticket.status, fromType: entry.statusType }, ...withStatus(entry, "Done", "completed") });
