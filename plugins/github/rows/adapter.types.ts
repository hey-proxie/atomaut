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
export type FlagEventsArguments = { item: any; at: string; label: string; labels: RowsHelpers["labels"] };

/** The labels a state change adds and removes, as the labels the item has now lack or carry them. */
export type LabelEdits = { add: string[]; remove: string[] };

/** The calls a test's `gh` stub recorded: each argument list, in order. */
export type Calls = string[][];

/** One answer of a test's `gh` stub: what it answers for the calls its predicate accepts. */
export type StubAnswer = { when: (arguments_: string[]) => boolean; reply: string | Error };

/** A named refusal a test runs the adapter through: its name and the `gh` stand-in that refuses. */
export type NamedRefusal = [string, (arguments_: string[]) => string];

