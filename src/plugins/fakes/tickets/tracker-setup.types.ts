import type { NewStateType } from "../../contracts/tracker/setup.types.ts";
import type { FakeFiling } from "./tracker-filing.types.ts";
import type { Tickets } from "./tracker-held.types.ts";
import type { HoldTicket } from "./tracker-stores.types.ts";

/** What `setup` created (contract 1.14), in order: a test reads it to see what the board's repairs made. */
export type FakeCreated = Readonly<{ kind: "state"; team: string; name: string; type: NewStateType }> | Readonly<{ kind: "label"; team: string; name: string }>
  | Readonly<{ kind: "epic"; team: string; key: string; title: string }>;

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
