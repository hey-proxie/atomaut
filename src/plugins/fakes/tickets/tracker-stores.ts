// @ts-check
/**
 * The stores of one fake tracker: its tickets and its records, filled from the seed.
 */

import type { Ticket } from "../../contracts/tracker-records.types.ts";
import type { Tickets } from "./tracker-held.types.ts";
import type { FakeRecords, FakeStores } from "./tracker-stores.types.ts";

export function fakeStoresOf(seed: readonly Ticket[]): FakeStores {
  const held: Tickets = new Map();
  const hold = (ticket: Ticket) => held.set(ticket.key, { ticket, statusType: ticket.statusType ?? "unstarted", blockedBy: [], pulls: {}, titles: {}, files: [], discussion: [] });
  for (const ticket of seed) hold(ticket);
  return { held, hold, ...fakeRecordsOf() };
}

function fakeRecordsOf(): FakeRecords {
  return {
    comments: [],
    calls: [],
    claimed: [],
    relations: [],
    filing: { ticketLabel: "Ticket mode", pickTeam: null, teams: ["FAKE"], labels: { FAKE: ["Ticket mode"] } },
    plan: { limit: null },
    created: [],
  };
}
