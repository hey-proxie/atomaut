import type { Priority } from "../../plugins/contracts/tracker-records.ts";
/** One ticket a run wrote. `parent`, `blockedBy` and `relatedTo` each name a ticket key or the `ref` of another ticket of the file. */
export type WrittenTicket = Readonly<{
  ref: string; title: string; description: string; priority: Priority; project: string | null; labels: readonly string[];
  parent: string | null; blockedBy: readonly string[]; relatedTo: readonly string[]; attach: readonly string[];
}>;

/** The keys of the tickets a ticket is related to, as a ring is followed. */
export type NextTickets = (ticket: WrittenTicket) => readonly string[];
