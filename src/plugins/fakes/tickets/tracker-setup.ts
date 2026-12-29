// @ts-check
/**
 * The fake's setup (contract 1.14): the states, labels and epics of a team, read and created.
 */

import type { TrackerSetup } from "../../contracts/tracker/setup.types.ts";
import { fakeTicket, freeKey } from "./tracker-fake-ticket.ts";
import type { Tickets } from "./tracker-held.types.ts";
import type { EpicToHold, FakeSetup, KnownTeam, OpenTicketKey, StateToAdd } from "./tracker-setup.types.ts";
import { statesOf } from "./tracker-states.ts";

/** The state types of a ticket that is no longer open. */
const CLOSED_TYPES: ReadonlySet<string> = new Set(["completed", "canceled", "duplicate"]);

/**
 * Contract 1.14's setup over `fake`: a team is one `setFiling` names or a ticket is in. Each operation is refused, as a tracker does, for another, and a name the team already has is not made twice.
 */
export function setupOf(fake: FakeSetup): TrackerSetup {
  const { held, filing } = fake;
  const known = (team: string): void => {
    if (filing.teams.includes(team) || held.values().some(({ ticket }) => ticket.team === team)) return;
    throw new Error(`fake tracker: no team ${JSON.stringify(team)}`);
  };
  return { ...setupReadsOf(fake, known), ...setupWritesOf(fake, known) };
}

/** The setup's reads of the tickets in `held`, the `filing` and the `created` of `fake`, each refused by `known` for a team the fake has none of. */
function setupReadsOf({ held, filing, created }: FakeSetup, known: KnownTeam): Pick<TrackerSetup, "states" | "labels" | "findEpic"> {
  return {
    findEpic: async (team, title) => { known(team); return openTicketOf(held, team, title); },
    states: async (team) => { known(team); return statesOf(team, created); },
    labels: async (team) => { known(team); return [...(filing.labels[team] ?? [])]; },
  };
}

/** The key of an open ticket of `team` in `held` with exactly `title`, or null. */
function openTicketOf(held: Tickets, team: string, title: string): OpenTicketKey | null {
  const open = held.values().find(({ ticket, statusType }) => ticket.team === team && ticket.title === title && !CLOSED_TYPES.has(statusType));
  return open === undefined ? null : { key: open.ticket.key };
}

/** The setup's writes to `fake`, each refused by `known` for a team the fake has none of. */
function setupWritesOf(fake: FakeSetup, known: KnownTeam): Pick<TrackerSetup, "createState" | "createLabel" | "createEpic"> {
  return {
    createState: async (team, name, type) => { known(team); addState(fake, team, { name, type }); },
    createLabel: async (team, name) => { known(team); addLabel(fake, team, name); },
    createEpic: async (team, epic) => { known(team); return { key: holdEpic(fake, team, epic) }; },
  };
}

/** Adds the state `name` of `type` to `team` in what the setup has `created`. THROWS when the team has its name. */
function addState({ created }: FakeSetup, team: string, { name, type }: StateToAdd): void {
  refuseTaken(statesOf(team, created).map((held) => held.name), name, "state");
  created.push({ kind: "state", team, name, type });
}

/** Adds the label `name` to `team`'s labels in `filing`, and to what the setup has `created`. THROWS when the team has it. */
function addLabel({ filing, created }: FakeSetup, team: string, name: string): void {
  const held = filing.labels[team] ?? [];
  refuseTaken(held, name, "label");
  Object.assign(filing, { labels: { ...filing.labels, [team]: [...held, name] } });
  created.push({ kind: "label", team, name });
}

/** THROWS, as a tracker does, when the `names` a team has include `name`, a `what`, whatever its case. */
function refuseTaken(names: readonly string[], name: string, what: string): void {
  if (names.some((taken) => taken.toLowerCase() === name.toLowerCase())) throw new Error(`fake tracker: the ${what} ${name} is there already`);
}

/** Holds with `hold` a plain ticket with no label in `team`, of the epic's `title` and `description`, under a key none of `held` has; records it in `created`, and answers the key. */
function holdEpic({ held, created, hold }: FakeSetup, team: string, { title, description }: EpicToHold): string {
  const key = freeKey(held);
  hold(fakeTicket(key, { title, description, team }));
  created.push({ kind: "epic", team, key, title });
  return key;
}
