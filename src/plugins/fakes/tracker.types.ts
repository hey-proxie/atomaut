import type { NewStateType, TicketSource } from "../contracts/tracker.types.ts";
import type { Ticket } from "../contracts/tracker-records.types.ts";
import type { FakeRelation, Tickets } from "./tickets/tracker-held.types.ts";
import type { BoardComment } from "./tickets/tracker-reads.types.ts";
import type { UpkeepPlan } from "./tickets/tracker-upkeep.types.ts";

/** The fake as a tracker: it has every optional operation but `runFiling`, which a test that needs it adds. */
export type FakeTicketSource = Required<Omit<TicketSource, "runFiling">> & Pick<TicketSource, "runFiling">;

/** What the fake files a ticket with (contract 1.10): the instance's ticket label, the team `tickets.pick` names, and the labels each team has. A test changes them with `setFiling`. */
export type FakeFiling = { ticketLabel: string | null; pickTeam: string | null; teams: string[]; labels: Record<string, string[]> };

/** A state a team has, by name, with the type the tracker gives it. */
export type NamedState = Readonly<{ name: string; type: string }>;

/** What `setup` created (contract 1.14), in order: a test reads it to see what the board's repairs made. */
export type FakeCreated = Readonly<{ kind: "state"; team: string; name: string; type: NewStateType }> | Readonly<{ kind: "label"; team: string; name: string }>
  | Readonly<{ kind: "epic"; team: string; key: string; title: string }>;

/** A ticket a claim names: its key and the person who claimed it. */
export type TicketClaim = { key: string; claimant: string };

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

/** The seams of a filing: the tickets, what it files with, its relations, how a ticket is held and what the setup created. */
export type FilingDependencies = Readonly<{ held: Tickets; filing: FakeFiling; relations: FakeRelation[]; hold: HoldTicket; created: readonly FakeCreated[] }>;

/** What the fake's setup works over: its tickets, what it files with, what it has `created`, and how a ticket is held. */
export type FakeSetup = Readonly<{ held: Tickets; filing: FakeFiling; created: FakeCreated[]; hold: HoldTicket }>;

/** A team the setup is asked about: the fake refuses it when it has no such team. */
export type KnownTeam = (team: string) => void;

/** A ticket found open by its key. */
export type OpenTicketKey = Readonly<{ key: string }>;

/** The state to add to a team: its name and the type the tracker gives it. */
export type StateToAdd = Readonly<{ name: string; type: NewStateType }>;

/** The epic to hold: its title and its description. */
export type EpicToHold = Readonly<{ title: string; description: string }>;

/** A request to undo a ticket's completion: the ticket's key, the comment asking for the undo, and the comments the ticket has so far. */
export type UndoRecord = { key: string; comment: string; comments: BoardComment[] };
