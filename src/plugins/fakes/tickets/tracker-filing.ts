// @ts-check
/**
 * The fake's writes that file a ticket, move it to any state and relate it to another (contract 1.10 and 1.12).
 */

import type { TicketSource } from "../../contracts/tracker.types.ts";
import type { FiledTicket, NewTicket, StateMove } from "../../contracts/tracker-records.types.ts";
import { fakeTicket, freeKey } from "./tracker-fake-ticket.ts";
import type { FakeFiling, FilingDependencies } from "./tracker-filing.types.ts";
import { heldOf, withStatus } from "./tracker-held.ts";
import type { FakeRelation, Tickets } from "./tracker-held.types.ts";
import type { FakeCreated } from "./tracker-setup.types.ts";
import { statesOf } from "./tracker-states.ts";
import type { NamedState } from "./tracker-states.types.ts";
import type { HoldTicket } from "./tracker-stores.types.ts";
import { FAKE_TRACKER_WRITING } from "./tracker-writing.ts";

/**
 * Contract 1.10's writes over `held`: file a ticket with what `filing` names, kept by `hold`, move one to any state by name, those `created` by setup included, and relate two, kept in `relations`; and 1.12's
 * removal of a relation. Each refuses as Linear's does and writes nothing when it refuses.
 */
export function filingOf({ held, filing, relations, hold, created }: FilingDependencies): Required<Pick<TicketSource, "createTicket" | "setState" | "link" | "unlink">> {
  return {
    ...ticketCreationOf(held, filing, hold),
    ...stateSetterOf(held, created),
    ...linkOf(held, relations),
    unlink: async (key, other, kind) => ({ removed: unlinkHeld(held, relations, { key, other, kind }) }),
  };
}

function ticketCreationOf(held: Tickets, filing: FakeFiling, hold: HoldTicket): Required<Pick<TicketSource, "createTicket">> {
  return {
    async createTicket(input: NewTicket): Promise<FiledTicket> {
      const team = teamFor(held, filing, input.parent);
      const label = labelFor(filing, team);
      const key = freeKey(held);
      hold(fakeTicket(key, { title: input.title, description: input.description, team, parent: input.parent, priority: FAKE_TRACKER_WRITING.priorities[input.priority], labels: [{ name: label, group: null }] }));
      return { key, url: `https://tracker.example.invalid/${key}`, team, label };
    },
  };
}

function stateSetterOf(held: Tickets, created: readonly FakeCreated[]): Required<Pick<TicketSource, "setState">> {
  return {
    async setState(key, state): Promise<StateMove> {
      const entry = heldOf(held, key);
      const target = stateNamed(statesOf(entry.ticket.team, created), key, state);
      const from = entry.ticket.status;
      if (from !== state) Object.assign(entry, withStatus(entry, target.name, target.type));
      return { from, to: state };
    },
  };
}

/**
 * The state of `states` named `state` for the ticket `key`; THROWS, naming the states there are, when there is none.
 * @param states the states of the ticket's team
 * @param key the ticket's key
 * @param state the state's name
 */
function stateNamed(states: readonly NamedState[], key: string, state: string): NamedState {
  const target = states.find(({ name }) => name === state);
  if (target === undefined) throw new Error(`${key}'s team has no state named ${state}: its states are ${states.map(({ name }) => name).join(", ")}`);
  return target;
}

function linkOf(held: Tickets, relations: FakeRelation[]): Required<Pick<TicketSource, "link">> {
  return {
    async link(key, other, kind) {
      heldOf(held, key);
      const blocked = heldOf(held, other);
      if (relations.some((relation) => relation.key === key && relation.other === other && relation.kind === kind)) return { added: false };
      relations.push({ key, other, kind });
      if (kind === "blocks" && !blocked.blockedBy.includes(key)) blocked.blockedBy.push(key);
      return { added: true };
    },
  };
}

/**
 * Remove from `relations` the relation `asked` names, as `link` would have made it (contract 1.12): `related` from whichever ticket it was asked on, and `blocks` also from the other ticket's blockers in `held`, as
 * `addBlockers` records it. Whether there was one to remove. THROWS for a key the fake holds none of.
 */
function unlinkHeld(held: Tickets, relations: FakeRelation[], asked: FakeRelation): boolean {
  heldOf(held, asked.key);
  const blocked = heldOf(held, asked.other);
  const isMatch = (relation: FakeRelation): boolean => relation.kind === asked.kind
    && ((relation.key === asked.key && relation.other === asked.other) || (asked.kind === "related" && relation.key === asked.other && relation.other === asked.key));
  const before = relations.length;
  relations.splice(0, relations.length, ...relations.filter((relation) => !isMatch(relation)));
  const blocker = asked.kind === "blocks" ? blocked.blockedBy.indexOf(asked.key) : -1;
  if (blocker !== -1) blocked.blockedBy.splice(blocker, 1);
  return relations.length < before || blocker !== -1;
}

/**
 * The team a new ticket is filed in: the parent's, else `tickets.pick`'s, else the workspace's only team. THROWS the sentence Linear's does when none is left.
 * @param held the tickets the fake holds
 * @param filing what the fake files with
 * @param parent the parent ticket's key, or null
 */
function teamFor(held: Tickets, filing: FakeFiling, parent: string | null): string {
  if (parent !== null) return heldOf(held, parent).ticket.team;
  if (filing.pickTeam !== null) return filing.pickTeam;
  if (filing.teams.length === 1) return filing.teams[0];
  throw new Error(`the ticket has no parent, tickets.pick names no team, and the workspace has ${filing.teams.length} teams: give a parent, or set tickets.pick.team`);
}

/**
 * The label a new ticket in `team` is given. THROWS the sentence Linear's does when the setting is unset or the team has no such label.
 * @param filing what the fake files with
 */
function labelFor(filing: FakeFiling, team: string): string {
  const label = filing.ticketLabel;
  if (label === null) throw new Error("tickets.providers.tracker.ticketLabel is not set, so the ticket would have no ticket label: set it to the label tickets are filed with, such as Ticket mode");
  if (!(filing.labels[team] ?? []).includes(label)) throw new Error(`team ${team} has no label named ${label} (tickets.providers.tracker.ticketLabel): nothing was filed`);
  return label;
}
