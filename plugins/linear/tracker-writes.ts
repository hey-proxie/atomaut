// @ts-check
/**
 * `atomaut mcp`'s `file_ticket`, `set_state`, `link` and `unlink` reach these through the board's `/api/tracker/` routes and the enabled tracker's source; a run never does, since the hook refuses those routes and tools.
 * Every value is a GraphQL variable, never written into a query's text.
 */
import { randomUUID } from "node:crypto";
import type { FiledTicket, LinkKind, NewTicket, Priority, StateMove } from "../../src/plugins/contracts/tracker.ts";
import type { TicketSource } from "../../src/plugins/contracts/tracker.types.ts";
import type { PickScope } from "../../src/ticket-mode/settings/settings.ts";

/** A create that is safe to try again: its mutation, whose input names an id of its own, what its answer made (null for none), and how the thing is asked for by that id. */
export type Create<T> = Readonly<{ text: string; variables: Record<string, unknown>; made: (data: unknown) => T | null; find: () => Promise<T | null> }>;

/** The calls to Linear these writes make, as `linear.ts` makes them: a GraphQL query, a ticket's fields by key (null when there is none), a create made once, a state move, and what a key that matched nothing says. They are `linear.ts`'s own, passed in, so there is one way to Linear and no import cycle. */
export type LinearCalls = Readonly<{
  query: <T>(text: string, variables: Record<string, unknown>) => Promise<T>;
  issue: <T>(identifier: string, fields: string) => Promise<T | null>;
  create: <T>(creation: Create<T>) => Promise<T | null>;
  setState: (identifier: string, id: string, target: Readonly<{ stateId: string; state: string }>) => Promise<void>;
  noSuchTicket: (identifier: string) => Error;
}>;

/** What filing needs beyond the call: the instance's ticket label (the tracker block's `ticketLabel`, null when unset) and the board's `tickets.pick` scope. */
export type Filing = Readonly<{ ticketLabel: string | null; pick: PickScope }>;

/** Linear's number for each priority the form names: the manifest's `writer.priorities`, which `tracker-writes.test.ts` holds this to. */
export const LINEAR_PRIORITIES: Readonly<Record<Priority, number>> = Object.freeze({ urgent: 1, high: 2, medium: 3, low: 4, none: 0 });

/** The setting the ticket label is read from, as a refusal names it. */
const LABEL_SETTING = "tickets.providers.tracker.ticketLabel";

export type Team = Readonly<{ id: string; key: string }>;

type Stateful = { id: string; state: { name: string }; team: { states: { nodes: { id: string; name: string }[] } } };

/** How a relation reads between two keys. */
const RELATION_WORDS: Readonly<Record<LinkKind, string>> = { blocks: "blocks", related: "is related to", duplicate: "is a duplicate of" };

type Related = {
  id: string; relations: { nodes: { id?: string; type: string; relatedIssue: { identifier: string } }[] }; inverseRelations: { nodes: { id?: string; type: string; issue: { identifier: string } }[] };
};

/** The fields a relation is found by, both ways, archived tickets included. */
const RELATED_FIELDS = "id relations(includeArchived: true) { nodes { type relatedIssue { identifier } } } inverseRelations(includeArchived: true) { nodes { type issue { identifier } } }";
/** {@link RELATED_FIELDS} with each relation's id, which a removal deletes it by. */
const RELATED_FIELDS_WITH_IDS = "id relations(includeArchived: true) { nodes { id type relatedIssue { identifier } } } inverseRelations(includeArchived: true) { nodes { id type issue { identifier } } }";

/** The Linear source's writes, and the removal of a relation, over `calls`, filing with `filing`. */
export const trackerWritesOf = (calls: LinearCalls, filing: Filing): Required<Pick<TicketSource, "createTicket" | "setState" | "link" | "unlink">> => ({
  createTicket: (input) => createTicketIn(calls, input, filing),
  setState: (identifier, state) => setStateOf(calls, identifier, state),
  link: (identifier, other, kind) => linkIssues(calls, identifier, { other, kind }),
  unlink: (identifier, other, kind) => unlinkIssues(calls, identifier, { other, kind }),
});

/**
 * Remove, through `calls`, the relation of `kind` between `identifier` and `other` that {@link linkIssues} would have made, found by the rule {@link alreadyLinked} reads: `blocks` and `duplicate` stored on
 * `identifier`, `related` on either ticket. A relation Linear does not have writes nothing and answers `removed: false`. THROWS for a key with no ticket and when Linear refuses.
 */
export async function unlinkIssues(calls: LinearCalls, identifier: string, { other, kind }: Readonly<{ other: string; kind: LinkKind }>): Promise<Readonly<{ removed: boolean }>> {
  const found = await calls.issue<Related>(identifier, RELATED_FIELDS_WITH_IDS);
  if (found === null) throw calls.noSuchTicket(identifier);
  if ((await calls.issue<{ id: string }>(other, "id")) === null) throw calls.noSuchTicket(other);
  const id = relationId(found, other, kind);
  if (id === null) return { removed: false };
  const { issueRelationDelete }: { issueRelationDelete: { success: boolean } } = await calls.query("mutation($id: String!) { issueRelationDelete(id: $id) { success } }", { id });
  if (!issueRelationDelete.success) throw new Error(`Linear did not remove the relation: ${identifier} ${RELATION_WORDS[kind]} ${other}`);
  return { removed: true };
}

/**
 * Relate `identifier` to `other`: `blocks` stores "identifier blocks other" and `duplicate` "identifier is a duplicate of other", each on `identifier` with `other` as the related ticket, the way
 * `addBlockers` stores a blocker. A relation Linear already has writes nothing and answers `added: false`. THROWS for a key with no ticket and when Linear refuses.
 * @param calls the calls to Linear
 * @param identifier the ticket the relation starts from
 * @param link the other ticket and the kind of relation
 * @param link.other the key of the ticket it relates to
 * @param link.kind the kind of relation
 */
export async function linkIssues(calls: LinearCalls, identifier: string, { other, kind }: Readonly<{ other: string; kind: LinkKind }>): Promise<Readonly<{ added: boolean }>> {
  const found = await calls.issue<Related>(identifier, RELATED_FIELDS);
  if (found === null) throw calls.noSuchTicket(identifier);
  const target = await calls.issue<{ id: string }>(other, "id");
  if (target === null) throw calls.noSuchTicket(other);
  if (alreadyLinked(found, other, kind)) return { added: false };
  const { issueRelationCreate }: { issueRelationCreate: { success: boolean } } = await calls.query(
    "mutation($issueId: String!, $relatedIssueId: String!, $type: IssueRelationType!) { issueRelationCreate(input: { issueId: $issueId, relatedIssueId: $relatedIssueId, type: $type }) { success } }",
    { issueId: found.id, relatedIssueId: target.id, type: kind });
  if (!issueRelationCreate.success) throw new Error(`Linear did not record that ${identifier} ${RELATION_WORDS[kind]} ${other}`);
  return { added: true };
}

/** Whether `found` already has the relation of `kind` to `other`: `blocks` and `duplicate` are stored on the ticket they start from, and `related` may be stored on either. PURE. */
export const alreadyLinked = (found: Pick<Related, "relations" | "inverseRelations">, other: string, kind: LinkKind): boolean => relationOf(found, other, kind) !== undefined;

/** The id of the relation of `kind` to `other` that {@link alreadyLinked} finds on `found`, or null when it has none. PURE. */
const relationId = (found: Pick<Related, "relations" | "inverseRelations">, other: string, kind: LinkKind): string | null => relationOf(found, other, kind)?.id ?? null;

/** The relation of `kind` between `found` and `other`: stored on `found`, or for `related` on either ticket. Undefined when there is none. PURE. */
function relationOf(found: Pick<Related, "relations" | "inverseRelations">, other: string, kind: LinkKind): Readonly<{ id?: string }> | undefined {
  const outward = found.relations.nodes.find(({ type, relatedIssue }) => type === kind && relatedIssue.identifier === other);
  if (outward !== undefined || kind !== "related") return outward;
  return found.inverseRelations.nodes.find(({ type, issue }) => type === kind && issue.identifier === other);
}

/**
 * Move `identifier` to its team's state named `state`, whatever it is in now. A ticket already there writes nothing. THROWS for a name the team lacks, listing its states, and for no ticket.
 * @param calls the calls to Linear
 * @param identifier the key of the ticket to move
 * @param state the name of the state to move it to
 */
export async function setStateOf(calls: LinearCalls, identifier: string, state: string): Promise<StateMove> {
  const found = await calls.issue<Stateful>(identifier, "id state { name } team { states { nodes { id name } } }");
  if (found === null) throw calls.noSuchTicket(identifier);
  const from = found.state.name;
  if (from === state) return { from, to: state };
  const target = found.team.states.nodes.find(({ name }) => name === state);
  if (target === undefined) throw new Error(`${identifier}'s team has no state named ${state}: its states are ${found.team.states.nodes.map(({ name }) => name).join(", ")}`);
  await calls.setState(identifier, found.id, { stateId: target.id, state });
  return { from, to: state };
}

/**
 * File `input` as a new ticket with the instance's ticket label, in the team {@link teamFor} picks. THROWS, having filed nothing, when the label setting is unset, the team has no such label, no team is
 * left, or Linear refuses.
 * @param calls the calls to Linear
 * @param input the ticket to file
 * @param filing the instance's ticket label and the board's team scope
 */
export async function createTicketIn(calls: LinearCalls, input: NewTicket, filing: Filing): Promise<FiledTicket> {
  const label = filing.ticketLabel;
  if (label === null) throw new Error(`${LABEL_SETTING} is not set, so the ticket would have no ticket label: set it to the label tickets are filed with, such as Ticket mode`);
  const { team, parentId } = await teamFor(calls, input.parent, filing.pick);
  const issue = await createIssue(calls, input, { teamId: team.id, labelIds: [await labelFor(calls, label, team)], ...(parentId === null ? {} : { parentId }) });
  return { key: issue.identifier, url: issue.url, team: team.key, label };
}

/** A ticket as a create or a read by id answers it. */
type Filed = { identifier: string; url: string };

/** Create, through `calls`, the ticket `input` describes, `placed` in its team with its label and parent. */
async function createIssue(calls: LinearCalls, input: NewTicket, placed: Readonly<Record<string, unknown>>): Promise<Filed> {
  const ticket = { title: input.title, description: input.description, priority: LINEAR_PRIORITIES[input.priority], ...placed };
  const issue = await createIssueOnce<Filed>(calls, ticket, "identifier url");
  if (issue === null) throw new Error(`Linear did not file the ticket "${input.title}"`);
  return issue;
}

/**
 * File the issue `input` describes through `calls`, under an id of its own, so it is filed once however often the create is tried, and answer its `fields`, or null when Linear did not file it.
 */
export function createIssueOnce<T>(calls: Pick<LinearCalls, "query" | "create">, input: Readonly<Record<string, unknown>>, fields: string): Promise<T | null> {
  return createIssueUnder<T>(calls, { id: randomUUID(), input, fields });
}

/**
 * {@link createIssueOnce} under an id the caller chose, which it keeps so that a board that restarted files the issue once.
 * @param calls the calls to Linear
 * @param filing the issue to file
 * @param filing.id the id it is filed under
 * @param filing.input the issue's fields
 * @param filing.fields what of the issue to answer
 */
export function createIssueUnder<T>(calls: Pick<LinearCalls, "query" | "create">, { id, input, fields }: Readonly<{ id: string; input: Readonly<Record<string, unknown>>; fields: string }>): Promise<T | null> {
  return calls.create<T>({
    text: `mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { ${fields} } } }`,
    variables: { input: { id, ...input } },
    made: (data) => {
      const { issueCreate } = data as { issueCreate: { success: boolean; issue: T | null } };
      return issueCreate.success ? issueCreate.issue : null;
    },
    find: async () => (await calls.query<{ issue: T | null }>(`query($id: String!) { issue(id: $id) { ${fields} } }`, { id })).issue,
  });
}

/**
 * The team a new ticket is filed in, in the writer brief's order: the parent's, else the team `tickets.pick` names, else the workspace's only team. THROWS when none is left.
 * @param calls the calls to Linear
 * @param parent the key of the ticket the new one goes under, or null for none
 * @param pick the board's team scope
 */
async function teamFor(calls: LinearCalls, parent: string | null, pick: PickScope): Promise<Readonly<{ team: Team; parentId: string | null }>> {
  if (parent === null) return { team: await teamOfWorkspace(calls, pick), parentId: null };
  const found = await calls.issue<{ id: string; team: Team }>(parent, "id team { id key }");
  if (found === null) throw calls.noSuchTicket(parent);
  return { team: found.team, parentId: found.id };
}

/**
 * The team `pick` names, or the workspace's only team; THROWS a sentence naming `tickets.pick.team` when neither is there.
 * @param calls the calls to Linear
 * @param pick the board's team scope
 */
export async function teamOfWorkspace(calls: Pick<LinearCalls, "query">, pick: PickScope): Promise<Team> {
  if (typeof pick === "object" && "team" in pick) return teamKeyed(calls, pick.team);
  const { teams }: { teams: { nodes: Team[] } } = await calls.query("query { teams(first: 2) { nodes { id key } } }", {});
  if (teams.nodes.length === 1) return teams.nodes[0];
  throw new Error(`the ticket has no parent, tickets.pick names no team, and the workspace has ${teams.nodes.length === 0 ? "no team" : "more than one team"}: give a parent, or set tickets.pick.team`);
}

/** The team whose key is `key`, asked through `calls`; THROWS when Linear has none by it. */
export async function teamKeyed(calls: Pick<LinearCalls, "query">, key: string): Promise<Team> {
  const { teams }: { teams: { nodes: Team[] } } = await calls.query("query($key: String!) { teams(first: 1, filter: { key: { eq: $key } }) { nodes { id key } } }", { key });
  if (teams.nodes.length === 0) throw new Error(`Linear has no team with the key ${key} (tickets.pick.team): nothing was filed`);
  return teams.nodes[0];
}

/**
 * The id of the label named `name` that `team` can use: the team's own, else the workspace's. THROWS a sentence naming the setting when there is none.
 * @param calls the calls to Linear
 * @param name the label's name
 * @param team the team that must be able to use it
 */
async function labelFor(calls: LinearCalls, name: string, team: Team): Promise<string> {
  const { issueLabels }: { issueLabels: { nodes: { id: string; team: { id: string } | null }[] } } = await calls.query(
    "query($name: String!) { issueLabels(first: 50, filter: { name: { eq: $name } }) { nodes { id team { id } } } }", { name });
  const usable = issueLabels.nodes.find((label) => label.team?.id === team.id) ?? issueLabels.nodes.find((label) => label.team === null);
  if (usable === undefined) throw new Error(`team ${team.key} has no label named ${name} (${LABEL_SETTING}): nothing was filed`);
  return usable.id;
}
