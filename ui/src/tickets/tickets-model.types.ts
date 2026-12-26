import type { Held } from "../../../src/ticket-mode/ticket-picking/assignee-filter.types.ts";
import type { PlanChoice, TicketNode } from "../../../src/ticket-mode/board-view/view-types-and-filters.types.ts";
import type { ConfigView, TicketView } from "../api/types.ts";

/** What the person has chosen to narrow the list by. An empty set, an empty search or no plan choice keeps every ticket. */
export type Filters = Readonly<{
  search: string;
  priorities: ReadonlySet<number>;
  plan: PlanChoice | null;
  labels: ReadonlySet<string>;
  /** The sidebar's Goal choice: an id from `shell-model.ts`. */
  goal: string;
}>;

/** What the shown tickets are kept by: the filters the person chose, and the plan pattern, or null when the board looks for none. */
export type ShownTicketsOptions = Readonly<{ filters: Filters; plan: RegExp | null }>;

/** One status of the list: its tickets as a tree, how many the filters keep and how many the project holds in the status. */
export type Section = Readonly<{ status: string; nodes: readonly TicketNode<TicketView>[]; shown: number; total: number }>;

/** One segment of the Assignee group. The count is only the pressed segment's, as the boards draw it; `undefined` while that scope is still being read. */
export type Segment = Readonly<{ scope: string; text: string; pressed: boolean; count: number | undefined }>;

/** What the Assignee segments are made from. */
export type SegmentSource = Readonly<{
  /** The chosen project's tickets whatever the scope (every ticket when no project is chosen), which each segment counts. */
  ofProject: readonly TicketView[];
  all: readonly TicketView[];
  scope: string;
  config: ConfigView;
  held: Held | null;
  scopesRead: ReadonlySet<string>;
}>;

/** The empty panel: its title and sentence, and whether it offers the board's buttons (New ticket, and Show anyone's tickets). `text` is null while the instance's sentence is being read. */
export type EmptyPanel = Readonly<{ title: string; text: string | null; offersActions: boolean }>;

/** An item of a filter menu: what it reads, how many tickets have it (none for "All"), and whether it is chosen. */
export type MenuItem = Readonly<{ id: string; text: string; count?: number; chosen: boolean }>;

/** A filter's dashed button and its menu: `label` is the filter's name, `name` what its button reads (the label, then what is chosen). `multiple` menus choose several items at once; the others, one. */
export type Menu = Readonly<{ id: string; label: string; name: string; multiple: boolean; items: readonly MenuItem[] }>;

/** The queue options of one batch: the model and effort it runs on, and whether it is planned first. */
export type BatchOptions = Readonly<{ model: string; effort: string; plan: boolean }>;

/** What the queue options come to for the selected tickets. */
export type QueueOptions = Readonly<{
  /** Plan first is offered: a selected ticket has no plan of its own, and this machine plans. */
  planOffered: boolean;
  /** What the batch runs on and whether it is planned first, as Queue sends it. */
  batch: BatchOptions;
  /** The batch differs from the default: the Custom pill shows. */
  custom: boolean;
  /** The Custom pill's words after "Custom · ". */
  customLabel: string;
}>;

/** The model and effort the person chose for this batch, which are only the parts that differ from the default (`batchOverride`). */
export type BatchOverride = Readonly<{ model?: string; effort?: string }>;

/** What the person chose for the next batch: the parts of the model and effort that differ from the default, and whether Plan first is ticked. */
export type BatchChoice = Readonly<{ override: BatchOverride; planFirst: boolean }>;

/** A ticket as the tests name it by its key. */
export type KeyedTicket = Readonly<{ key: string }>;

/** The plan-first tick a test gives a batch: whether Plan first is ticked. */
export type PlanFirstChoice = Readonly<{ planFirst: boolean }>;

/** The label group a label menu was made from: `group` is null for the labels in no group. */
export type MenuGroup = { group: string | null };
