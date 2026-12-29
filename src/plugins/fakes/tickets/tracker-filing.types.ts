import type { FakeRelation, Tickets } from "./tracker-held.types.ts";
import type { FakeCreated } from "./tracker-setup.types.ts";
import type { HoldTicket } from "./tracker-stores.types.ts";

/** What the fake files a ticket with (contract 1.10): the instance's ticket label, the team `tickets.pick` names, and the labels each team has. A test changes them with `setFiling`. */
export type FakeFiling = { ticketLabel: string | null; pickTeam: string | null; teams: string[]; labels: Record<string, string[]> };

/** The seams of a filing: the tickets, what it files with, its relations, how a ticket is held and what the setup created. */
export type FilingDependencies = Readonly<{ held: Tickets; filing: FakeFiling; relations: FakeRelation[]; hold: HoldTicket; created: readonly FakeCreated[] }>;
