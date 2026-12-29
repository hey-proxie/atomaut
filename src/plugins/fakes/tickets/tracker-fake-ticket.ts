// @ts-check
/**
 * A new ticket of the fake: its required fields and a key none it holds has.
 */

import type { Ticket } from "../../contracts/tracker-records.types.ts";
import type { Tickets } from "./tracker-held.types.ts";

/** The next `FAKE-` key no ticket of `held` has, so a ticket the fake makes never replaces a seeded one. */
export function freeKey(held: Tickets): string {
  let next = 1;
  while (held.has(`FAKE-${next}`)) next += 1;
  return `FAKE-${next}`;
}

/**
 * A ticket with every required field, for a test to seed: only what it names differs.
 * @param key the ticket's key
 * @param over the fields that differ
 */
export function fakeTicket(key: string, over: Partial<Ticket> = {}): Ticket {
  return { key, title: `Ticket ${key}`, description: `The description of ${key}.`, url: `https://tracker.example.invalid/${key}`, branch: `admin/${key.toLowerCase()}`,
    status: "Todo", statusOrder: 1, team: "FAKE", project: null, priority: 0, parent: null, ...over };
}
