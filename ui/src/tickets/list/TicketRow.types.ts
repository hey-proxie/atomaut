import type { TicketNode } from "../../../../src/ticket-mode/board-view/view-types-and-filters.types.ts";
import type { ReadinessView } from "../../../../src/ticket-mode/readiness/readiness.types.ts";
import type { QueueView, TicketView } from "../../api/types.ts";
import type { ScoredReadiness } from "./readiness-model.types.ts";
import type { ReadinessScores } from "./use-readiness.types.ts";

/** What a row needs of the page: the queue, the selection, which parents are open, whether rows name their owner, and what the row's buttons do. */
export type RowContext = Readonly<{
  queue: QueueView | null;
  selected: ReadonlySet<string>;
  openParents: ReadonlySet<string>;
  showsOwner: boolean;
  /** Why Grill is disabled on this machine, or null when it is not. */
  grillReason: string | null;
  /** The pattern a plan's name matches (`tickets.plan`), or null when the board looks for none, and every ticket the board knows, parents included: what the no-plan mark reads. */
  plan: RegExp | null;
  planUniverse: readonly TicketView[];
  /** True while the instance cannot be reached: the rows are the last known ones, and nothing on them can be picked, queued or grilled. */
  paused: boolean;
  /** The list is the tab's kept copy: the buttons that write wait for the instance's own answer, and the rows are drawn as they are. */
  held: boolean;
  /** Each listed ticket's readiness score, empty while the feature is off; and why "Improve with the writer" is disabled on this machine, or null when it is not. */
  readiness: ReadinessScores;
  improveReason: string | null;
  pick: (keys: readonly string[]) => void;
  unpick: (keys: readonly string[]) => void;
  toggleParent: (key: string) => void;
  queueChildren: (ticket: TicketView) => void;
  grill: (ticket: TicketView) => void;
  improve: (ticket: TicketView, view: Extract<ReadinessView, { state: "scored" }>) => void;
}>;

/** The props of a ticket in the tree, and of the tickets under it: the node, how far it is indented, and what the row needs of the page. */
export type TreeNodeProps = Readonly<{ node: TicketNode<TicketView>; depth: number; context: RowContext }>;

/** The props of a parent's fold button and checkbox: the parent and what the row needs of the page. */
export type ParentNodeProps = Readonly<{ node: TicketNode<TicketView>; context: RowContext }>;

/** The props of a parent's line: its key, title, labels and count. */
export type ParentLineProps = Readonly<{ node: TicketNode<TicketView> }>;

/** The props of a row for one ticket: the ticket, how far it is indented, and what the row needs of the page. */
export type TicketRowProps = Readonly<{ ticket: TicketView; depth: number; context: RowContext }>;

/** The props of a part of a row for one ticket: the ticket and what the row needs of the page. */
export type TicketContextProps = Readonly<{ ticket: TicketView; context: RowContext }>;

/** The props of a part of a row that needs only the ticket. */
export type TicketProps = Readonly<{ ticket: TicketView }>;

/** The props of a low readiness score: the ticket, its scored view, and what the row needs of the page. */
export type LowReadinessProps = Readonly<{ ticket: TicketView; view: ScoredReadiness; context: RowContext }>;
