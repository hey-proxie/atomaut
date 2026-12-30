import type { RowsHelpers } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { ApiBudget, EventFilter, PortEvent, TicketState } from "../../../src/ticket-port/port.types.ts";

/** The labels that carry state, from the project's vocabulary: label to state and state to label. */
export type StateTables = Readonly<{ stateLabel: Readonly<Partial<Record<TicketState, string>>>; stateOfLabel: ReadonlyMap<string, TicketState> }>;
/** What core owns of row mode that the adapter reads: the project's labels and the tables built from them, its board, how waits are read and how GitHub's pool is read. */
export type Vocab = Readonly<{ labels: RowsHelpers["labels"]; tables: StateTables; board: RowsHelpers["board"]; waits: RowsHelpers["waits"]; pool: RowsHelpers["pool"] }>;
/** What the adapter's functions read a repository through: the `gh` seam, the repository's owner and name, the Status write and the vocabulary. */
export type Repository = Readonly<{
  run: (arguments_: string[]) => string;
  scope: string;
  owner: string;
  name: string;
  chairmanLogins: readonly string[];
  moveStatus: (id: number, statusName: string) => void;
  vocab: Vocab;
}>;
/**
 * A subscriber and the events it wants. Events are not pulled here: whoever reads the tracker publishes what it saw, and a subscriber is told as a hint to read again, so nothing polls on its behalf.
 */
export type Subscriber = { filter: EventFilter; handler: (event: PortEvent) => void };
/** What a change writes: the labels to add and to remove, and the board Status to move to (`null` for none). */
export type StateEdit = { add: Set<string>; remove: Set<string>; status: string | null };

/** Reports the API budget a read left, to the caller that asked for it. */
export type BudgetReporter = (budget: ApiBudget) => void;

/** Where a page of open items is read from: the cursor after the last item read, and the page's number. */
export type PageCursor = { after: string | null; page: number };

/** What `flagEventsOf` reads of one item: the item, when the event happened, the label it is about and the labels the item carries. */
export type FlagEventsArguments = { item: TimelineNode; at: string; label: string; labels: RowsHelpers["labels"] };

/** The labels a state change adds and removes, as the labels the item has now lack or carry them. */
export type LabelEdits = { add: string[]; remove: string[] };

/** The calls a test's `gh` stub recorded: each argument list, in order. */
export type Calls = string[][];

/** One answer of a test's `gh` stub: what it answers for the calls its predicate accepts. */
export type StubAnswer = { when: (arguments_: string[]) => boolean; reply: string | Error };

/** A named refusal a test runs the adapter through: its name and the `gh` stand-in that refuses. */
export type NamedRefusal = [string, (arguments_: string[]) => string];


/** Who did something, as GraphQL names them. */
export type ActorNode = { login?: string };

/** A node that names an issue or pull request, in its own repository or in the one that was asked. */
export type ReferencedNode = { number?: number; repository?: { nameWithOwner?: string } };

/** A project item of an issue, with the value of its `Status` field where the query asks for it, left out where it has none. */
export type ProjectItemNode = { project?: { number?: number }; fieldValueByName?: { name?: unknown } };

/** One node of an issue's timeline: a label added or removed, or a comment. `actor` and `author` are `null` for a deleted account, and left out of an answer whose query or event has none. */
export type TimelineNode = { __typename?: string; createdAt?: string; label?: { name?: string }; body?: string } & { actor: ActorNode | null; author: ActorNode | null };

/** An issue as `ITEM_QUERY` and `OPEN_ITEMS_QUERY` answer it: each query asks for some of these fields. */
export type IssueNode = {
  number: number;
  title?: string;
  body?: string;
  state?: string;
  createdAt?: string;
  labels?: { nodes?: { name?: string }[] };
  projectItems?: { totalCount?: number; nodes?: ProjectItemNode[] };
  subIssues?: { nodes?: ReferencedNode[] };
  blockedBy?: { nodes?: (ReferencedNode & { state?: string })[] };
  closedByPullRequestsReferences?: { nodes?: ReferencedNode[] };
  timelineItems?: { nodes?: TimelineNode[] };
  author: ActorNode | null;
  parent?: ReferencedNode;
};

/** The `issues` connection of a repository. */
export type OpenIssuesConnection = { nodes: IssueNode[]; pageInfo?: { hasNextPage?: boolean; endCursor: string | null } };

/** GraphQL's answer to `OPEN_ITEMS_QUERY`. */
export type IssuesAnswer = { errors?: unknown; data?: { repository?: { issues?: OpenIssuesConnection } } };

/** GraphQL's answer to `ITEM_QUERY`. */
export type IssueAnswer = { errors?: unknown; data?: { repository?: { issue?: IssueNode } } };

/** A list of nodes as `ITEM_QUERY` answers it, with their count where the query asks it. */
export type CountedNodes<Node> = { totalCount?: number; nodes?: Node[] };
