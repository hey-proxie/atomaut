import type { LinkKind } from "../../src/plugins/contracts/tracker-records.ts";
import type { PickScope } from "../../src/ticket-mode/settings/index.types.ts";
import type { linearSource } from "./linear.ts";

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

/** A team of Linear: its id and its key, such as A11. */
export type Team = Readonly<{ id: string; key: string }>;

/** A state a ticket is in, with the states its team has, read to move it. */
export type Stateful = { id: string; state: { name: string }; team: { states: { nodes: { id: string; name: string }[] } } };

/** A ticket as the relation reads find it: its relations, both ways, each with its kind and the key of the other ticket. */
export type Related = {
  id: string; relations: { nodes: { id?: string; type: string; relatedIssue: { identifier: string } }[] }; inverseRelations: { nodes: { id?: string; type: string; issue: { identifier: string } }[] };
};

/** A ticket as a create or a read by id answers it. */
export type Filed = { identifier: string; url: string };

/** The other ticket of a relation, and the kind of relation between them. */
export type RelationTarget = Readonly<{ other: string; kind: LinkKind }>;

/** The answer to the removal of a relation: whether Linear had one to remove. */
export type RelationRemoval = Readonly<{ removed: boolean }>;

/** The answer to the recording of a relation: whether Linear did not have it already. */
export type RelationAddition = Readonly<{ added: boolean }>;

/** A ticket's id, as a read of a ticket by its key answers it. */
export type IssueRef = { id: string };

/** A relation a read finds on a ticket, with its id when the read asked for ids. */
export type RelationRef = Readonly<{ id?: string }>;

/** Linear's answer to the deletion of a relation: whether it succeeded. */
export type RelationDeleted = { issueRelationDelete: { success: boolean } };

/** Linear's answer to the creation of a relation: whether it succeeded. */
export type RelationCreated = { issueRelationCreate: { success: boolean } };

/** Linear's answer to the creation of an issue: whether it succeeded, and the issue it made. */
export type IssueCreated<T> = { issueCreate: { success: boolean; issue: T | null } };

/** Linear's answer to a read of one issue by its id: the issue, or null when Linear holds none by that id. */
export type IssueRead<T> = { issue: T | null };

/** An issue to file under an id of the caller's: the id, the issue's fields, and what of the issue to answer. */
export type IssueCreation = Readonly<{ id: string; input: Readonly<Record<string, unknown>>; fields: string }>;

/** Linear's answer to a read of teams: the teams it holds. */
export type TeamsLookup = { teams: { nodes: Team[] } };

/** Linear's answer to a read of labels by name: each label with the team it belongs to, or null when it belongs to the workspace. */
export type IssueLabelsLookup = { issueLabels: { nodes: { id: string; team: { id: string } | null }[] } };

/** Where a ticket is filed: its team, and the id of its parent, or null when it has none. */
export type Placement = Readonly<{ team: Team; parentId: string | null }>;

/** A parent ticket Linear holds: its id and its team. */
export type ParentIssue = { id: string; team: Team };

/** A GraphQL request as it was sent: its query text and its variables. */
export type QueryBody = { query: string; variables: Record<string, unknown> };

/** The input of a create, as a test reads its label ids and its parent back. */
export type CreatedIssueInput = { labelIds: string[]; parentId?: string };

/** The input of a create, as a test reads its parent back. */
export type IssueParentInput = { parentId?: string };

/** A GraphQL request whose variables name an id, as a test reads them. */
export type IdentifiedRequest = { query: string; variables: { id?: string; input?: { id: string } } };

/** A GraphQL request read for its query text alone. */
export type QueryText = { query: string };

/** What a refused link's error may carry to say a ticket of it is archived. */
export type TicketArchivedError = { ticketArchived?: unknown; ticketMissing?: unknown };

/** One write a test makes of the Linear source. */
export type SourceWrite = (source: ReturnType<typeof linearSource>) => Promise<unknown>;
