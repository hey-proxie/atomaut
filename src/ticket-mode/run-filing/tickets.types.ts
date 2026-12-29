import type { Priority } from "../../plugins/contracts/tracker-records.ts";
/** One ticket a run wrote. `parent`, `blockedBy` and `relatedTo` each name a ticket key or the `ref` of another ticket of the file. */
export type WrittenTicket = Readonly<{
  ref: string; title: string; description: string; priority: Priority; project: string | null; labels: readonly string[];
  parent: string | null; blockedBy: readonly string[]; relatedTo: readonly string[]; attach: readonly string[];
}>;

/** The lists of texts a ticket holds. */
export type TicketLists = Pick<WrittenTicket, "labels" | "blockedBy" | "relatedTo" | "attach">;

/** {@link TicketLists} as read from a run's file: null for one that is no list of texts. */
export type ListsAsRead = Readonly<Record<keyof TicketLists, readonly string[] | null>>;

/** The keys of the tickets a ticket is related to, as a ring is followed. */
export type NextTickets = (ticket: WrittenTicket) => readonly string[];
