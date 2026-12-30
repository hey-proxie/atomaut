/** Trackers that hold the tickets a test gives them, and file a run's tickets. */

import type { TicketSource } from "../../../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../../../plugins/contracts/tracker-records.types.ts";
import { source } from "../run-setup-fixture/default-tracker.test.support.ts";
import type { CreateFiling } from "./board-trackers.test.support.types.ts";

/**
 * A ticket as the tracker holds it, for the tracker's reads.
 * @param key the ticket's key
 */
export const ticketOf = (key: string): Ticket => ({ key, title: `Title ${key}`, description: "", url: `https://linear.app/x/${key}`, branch: key.toLowerCase(), status: "Backlog",
  statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;

/** A tracker the board files a run's tickets through (HEY-285), each create answered by `create`. */
export function filingTracker(create: CreateFiling = async () => ({ key: "NBF-1", url: "https://linear.app/x/NBF-1" })): TicketSource {
  return { ...trackerOf({ "NBF-1": { url: "https://linear.app/x/NBF-1" } }), runFiling: { resolve: async () => ({ team: "NBF", input: {} }), create } };
}

/**
 * A tracker that holds the given tickets, read back by key. A ticket it does not hold is not in the tracker.
 * @param tickets the tickets the tracker holds, by key, over the defaults of `ticketOf`
 */
export function trackerOf(tickets: Record<string, Partial<Ticket>> = {}): TicketSource {
  return { ...source, read: async (key) => (tickets[key] === undefined ? null : { ...ticketOf(key), ...tickets[key] }) as Ticket };
}
