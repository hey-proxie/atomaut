import type { Ticket } from "../../contracts/tracker-records.types.ts";
import type { TicketClaim } from "./tracker-board-writes.types.ts";
import type { FakeFiling } from "./tracker-filing.types.ts";
import type { FakeRelation, Tickets } from "./tracker-held.types.ts";
import type { BoardComment } from "./tracker-reads.types.ts";
import type { FakeCreated } from "./tracker-setup.types.ts";
import type { UpkeepPlan } from "./tracker-upkeep.types.ts";

/** The fake's stores, as a test's record of them: what its sources, writes and controls read and write. */
export type FakeRecords = {
  comments: BoardComment[];
  calls: string[];
  claimed: TicketClaim[];
  relations: FakeRelation[];
  filing: FakeFiling;
  plan: UpkeepPlan;
  created: FakeCreated[];
};

/** Holds a ticket in the fake's tickets, with nothing said of what it returns. */
export type HoldTicket = (ticket: Ticket) => void;

/** Holds a ticket in the fake's tickets, and answers the tickets it holds. */
export type HoldTicketInStores = (ticket: Ticket) => Tickets;

/** The fake's stores: its records, its tickets and how a ticket is held. */
export type FakeStores = FakeRecords & { held: Tickets; hold: HoldTicketInStores };
