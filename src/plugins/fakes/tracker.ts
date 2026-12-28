// @ts-check
/**
 * The in-memory tracker (A11-158): the reference that passes `runTrackerConformance`, and what core's tests use in place of Linear.
 * IT HOLDS TICKETS AND NOTHING ELSE. A test seeds them (`seed`), and reads what the board did to them (`ticketOf`, `comments`, `calls`) rather than what core believes it did.
 * It implements every optional operation but `runFiling`, so a test of the board's planning, ordering or completion has a tracker that takes part; a test of a tracker that has none builds
 * its own object, which is a `TicketSource` too.
 */
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";

import type { TicketSource, TrackerSetup } from "../contracts/tracker.types.ts";
import { DEFAULT_KEYWORDS } from "../contracts/tracker-records.ts";
import type { AutomaticCompletionUndo, FiledTicket, NewTicket, PullState, StateMove, Ticket, TicketComment } from "../contracts/tracker-records.types.ts";
import { completedBy, EPOCH, heldOf, isOpen, withStatus } from "./tickets/tracker-held.ts";
import type { Completion, FakeRelation, Tickets } from "./tickets/tracker-held.types.ts";
import { projectReadsOf, readsOf } from "./tickets/tracker-reads.ts";
import type { BoardComment } from "./tickets/tracker-reads.types.ts";
import { upkeepControlsOf, upkeepOf } from "./tickets/tracker-upkeep.ts";
import { FAKE_TRACKER_WRITING } from "./tickets/tracker-writing.ts";
import type { EpicToHold, FakeCreated, FakeFiling, FakeRecords, FakeSetup, FakeStores, FakeTicketSource, FilingDependencies, HoldTicket, HoldTicketInStores, KnownTeam, NamedState, OpenTicketKey, StateToAdd, TicketClaim, UndoRecord } from "./tracker.types.ts";

export { FAKE_TRACKER_WRITING } from "./tickets/tracker-writing.ts";

/** The states every team of the fake has, by name, with the type the tracker gives each (contract 1.10's `setState` moves by name). */
export const FAKE_STATES: readonly NamedState[] = Object.freeze([
  { name: "Backlog", type: "backlog" }, { name: "Todo", type: "unstarted" }, { name: "In Progress", type: "started" },
  { name: "Done", type: "completed" }, { name: "Canceled", type: "canceled" }, { name: "Duplicate", type: "duplicate" },
]);

/** The state types of a ticket that is no longer open. */
const CLOSED_TYPES: ReadonlySet<string> = new Set(["completed", "canceled", "duplicate"]);

/** The state types of a ticket that has not started (contract 1.13): what `labelled` lists. */
const NOT_STARTED = new Set(["backlog", "unstarted"]);

export function createFakeTracker(seed: readonly Ticket[] = []) {
  const fake = fakeStoresOf(seed);
  const { held, comments, calls, claimed, relations, filing, plan, created, hold } = fake;
  const source: FakeTicketSource = { ...readsOf(held, calls, comments), ...projectReadsOf(held), ...labelledReadOf(held, calls), ...writesOf(held, comments, claimed), ...filingOf({ held, filing, relations, hold, created }), ...upkeepOf(held, plan, relations), setup: setupOf({ held, filing, created, hold }), keywords: DEFAULT_KEYWORDS };
  const controls = { ...ticketControlsOf(held, hold), ...attachmentControlsOf(held), ...completionAndClaimControlsOf(held), ...recordControlsOf(fake) };
  return Object.assign(source, upkeepControlsOf(held, plan), priorityControlOf(held), controls);
}

function fakeStoresOf(seed: readonly Ticket[]): FakeStores {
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

function ticketControlsOf(held: Tickets, hold: HoldTicketInStores) {
  return {
    seed: hold,
    ticketOf: (key: string): Ticket | undefined => held.get(key)?.ticket,
    linkPull(key: string, url: string, state: PullState) {
      heldOf(held, key).pulls[url] = state;
    },
    titlePull(key: string, url: string, title: string) {
      heldOf(held, key).titles[url] = title;
    },
  };
}

function attachmentControlsOf(held: Tickets) {
  return {
    attach(key: string, file: string, text = "") {
      heldOf(held, key).files.push({ name: file, text });
    },
    discuss(key: string, comment: TicketComment) {
      heldOf(held, key).discussion.push(comment);
    },
  };
}

function completionAndClaimControlsOf(held: Tickets) {
  return {
    completeAs(key: string, by: Completion["by"]) {
      const entry = heldOf(held, key);
      Object.assign(entry, completedBy(entry, by));
    },
    setClaimant(key: string, claimant: string | undefined) {
      heldOf(held, key).claimant = claimant;
    },
  };
}

function recordControlsOf(records: FakeRecords) {
  return {
    setFiling(change: Partial<FakeFiling>) {
      Object.assign(records.filing, change);
    },
    relations: records.relations,
    comments: records.comments,
    created: records.created,
    claimed: records.claimed,
    calls: records.calls,
  };
}

/**
 * Contract 1.13's `labelled`: the tickets that carry the label and have not started, in the order they were seeded. The call is recorded in `calls`, as the reads are.
 * @param held the tickets the fake holds, each with its state's type
 * @param calls the list the call is recorded in
 */
function labelledReadOf(held: Tickets, calls: string[]): Required<Pick<TicketSource, "labelled">> {
  return {
    labelled: async (label) => {
      calls.push(`labelled ${label}`);
      return held.values().filter((entry) => NOT_STARTED.has(entry.statusType) && (entry.ticket.labels ?? []).some((each) => each.name === label)).map(({ ticket, statusType }) => ({ ...ticket, statusType })).toArray();
    },
  };
}

/**
 * Contract 1.10's writes over `held`: file a ticket with what `filing` names, kept by `hold`, move one to any state by name, those `created` by setup included, and relate two, kept in `relations`; and 1.12's
 * removal of a relation. Each refuses as Linear's does and writes nothing when it refuses.
 */
function filingOf({ held, filing, relations, hold, created }: FilingDependencies): Required<Pick<TicketSource, "createTicket" | "setState" | "link" | "unlink">> {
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

/** The next `FAKE-` key no ticket of `held` has, so a ticket the fake makes never replaces a seeded one. */
function freeKey(held: Tickets): string {
  let next = 1;
  while (held.has(`FAKE-${next}`)) next += 1;
  return `FAKE-${next}`;
}

/** The states of `team`: every team's {@link FAKE_STATES}, and those of `created` that are states setup made in it. */
const statesOf = (team: string, created: readonly FakeCreated[]): readonly NamedState[] =>
  [...FAKE_STATES, ...created.flatMap((made) => (made.kind === "state" && made.team === team ? { name: made.name, type: made.type } : []))];

/**
 * Contract 1.14's setup over `fake`: a team is one `setFiling` names or a ticket is in. Each operation is refused, as a tracker does, for another, and a name the team already has is not made twice.
 */
function setupOf(fake: FakeSetup): TrackerSetup {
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
 * A ticket with every required field, for a test to seed: only what it names differs.
 * @param key the ticket's key
 * @param over the fields that differ
 */
export function fakeTicket(key: string, over: Partial<Ticket> = {}): Ticket {
  return { key, title: `Ticket ${key}`, description: `The description of ${key}.`, url: `https://tracker.example.invalid/${key}`, branch: `admin/${key.toLowerCase()}`,
    status: "Todo", statusOrder: 1, team: "FAKE", project: null, priority: 0, parent: null, ...over };
}

/** The control over the priority of the tickets of `held`: `setPriority` sets one as a person would in the tracker (HEY-312), numbered as `Ticket.priority` is. */
const priorityControlOf = (held: Tickets) => ({
  setPriority: (key: string, priority: number): void => {
    const entry = heldOf(held, key);
    entry.ticket = { ...entry.ticket, priority };
  },
});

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

/**
 * The writes: what the board does to a ticket. Each is idempotent where the contract says so.
 * @param held the tickets the fake holds
 * @param comments the comments the board posted
 * @param claimed the claims the fake wrote
 */
function writesOf(held: Tickets, comments: BoardComment[], claimed: TicketClaim[]): Required<Pick<TicketSource, "attachPlan" | "detachPlan" | "moveToWorkingState" | "restoreState" | "undoAutomaticCompletion" | "addBlockers" | "complete" | "comment" | "updateTicketText" | "claim">> {
  return {
    ...attachPlanOf(held),
    ...detachPlanAndBlockersOf(held),
    ...workingStateMoveOf(held),
    ...restoreStateOf(held),
    ...completionUndoOf(held, comments),
    ...completionOf(held, comments),
    ...commentAndTextOf(held, comments),
    ...claimOf(held, claimed),
  };
}

function attachPlanOf(held: Tickets): Required<Pick<TicketSource, "attachPlan">> {
  return {
    async attachPlan(key, files, state) {
      const entry = heldOf(held, key);
      const attached = files.map((file) => ({ name: basename(file), text: existsSync(file) ? readFileSync(file, "utf8") : "" }));
      entry.files = [...entry.files.filter(({ name }) => attached.every((file) => file.name !== name)), ...attached];
      if (state !== null && entry.statusType === "unstarted") Object.assign(entry, withStatus(entry, state, "started"));
      return null;
    },
  };
}

function detachPlanAndBlockersOf(held: Tickets): Required<Pick<TicketSource, "detachPlan" | "addBlockers">> {
  return {
    async detachPlan(key, titles) {
      const entry = heldOf(held, key);
      entry.files = entry.files.filter(({ name }) => !titles.includes(name) && !titles.includes(basename(name)));
    },
    async addBlockers(key, blockerKeys) {
      const entry = heldOf(held, key);
      for (const blocker of blockerKeys) if (!entry.blockedBy.includes(blocker)) entry.blockedBy.push(blocker);
    },
  };
}

function workingStateMoveOf(held: Tickets): Required<Pick<TicketSource, "moveToWorkingState">> {
  return {
    async moveToWorkingState(key, state) {
      const entry = heldOf(held, key);
      if (entry.statusType !== "unstarted") return { moved: null, note: null };
      const moved: StateMove = { from: entry.ticket.status, to: state };
      Object.assign(entry, withStatus(entry, state, "started"));
      return { moved, note: null };
    },
  };
}

function restoreStateOf(held: Tickets): Required<Pick<TicketSource, "restoreState">> {
  return {
    async restoreState(key, move) {
      const entry = heldOf(held, key);
      if (entry.ticket.status === move.to) Object.assign(entry, withStatus(entry, move.from, "unstarted"));
      return null;
    },
  };
}


function completionUndoOf(held: Tickets, comments: BoardComment[]): Required<Pick<TicketSource, "undoAutomaticCompletion">> {
  return {
    async undoAutomaticCompletion(key, comment) {
      return undoCompletion(held, { key, comment, comments });
    },
  };
}

function undoCompletion(held: Tickets, { key, comment, comments }: UndoRecord): AutomaticCompletionUndo {
  const entry = heldOf(held, key);
  if (entry.statusType !== "completed") return { reopened: null, by: "none", note: null };
  const { completion } = entry;
  if (completion === undefined) return { reopened: null, by: "unknown", note: `the fake has no record of who completed ${key}` };
  if (completion.by === "person") return { reopened: null, by: "person", note: null };
  const reopened: StateMove = { from: completion.from, to: entry.ticket.status };
  Object.assign(entry, withStatus(entry, completion.from, completion.fromType));
  delete entry.completion;
  comments.push({ key, text: comment });
  return { reopened, by: "integration", note: null };
}

function completionOf(held: Tickets, comments: BoardComment[]): Required<Pick<TicketSource, "complete">> {
  return {
    async complete(key, comment) {
      const entry = heldOf(held, key);
      if (!isOpen(entry)) return null;
      comments.push({ key, text: comment });
      Object.assign(entry, completedBy(entry, "person"));
      return null;
    },
  };
}

function commentAndTextOf(held: Tickets, comments: BoardComment[]): Required<Pick<TicketSource, "comment" | "updateTicketText">> {
  return {
    async comment(key, body) {
      heldOf(held, key);
      comments.push({ key, text: body });
    },
    async updateTicketText(key, text) {
      const entry = heldOf(held, key);
      entry.ticket = { ...entry.ticket, ...(text.title !== undefined && { title: text.title }), ...(text.description !== undefined && { description: text.description }), updatedAt: new Date(Date.parse(entry.ticket.updatedAt ?? EPOCH) + 1000).toISOString() };
    },
  };
}

function claimOf(held: Tickets, claimed: TicketClaim[]): Required<Pick<TicketSource, "claim">> {
  return {
    async claim(key, claimant) {
      const entry = heldOf(held, key);
      if (entry.claimant === claimant) return;
      entry.claimant = claimant;
      claimed.push({ key, claimant });
    },
  };
}
