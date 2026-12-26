import type { RUN_STATUSES } from "./view-types-and-filters.ts";
/** The Pick list's filters. An empty set, an empty search or no plan filter keeps every ticket. */
export type PickFilter = Readonly<{ projects?: ReadonlySet<string>; search?: string; plan?: PlanFilter | null; priorities?: ReadonlySet<number> }>;

/** Which tickets the plan filter keeps: those with a plan of their own, or those without one. */
export type PlanChoice = "with" | "without";

/** The plan filter in force: the pattern a plan's name matches, and which tickets to keep. */
export type PlanFilter = Readonly<{ pattern: RegExp; choice: PlanChoice }>;

/** A run's status on the board, after GitHub's Actions runs: each has its own icon and filter. */
export type RunStatus = (typeof RUN_STATUSES)[number]["status"];

/** Where a browser keeps the view's settings between visits; `localStorage` in the page. */
export type Storage = Readonly<{ getItem(name: string): string | null; setItem(name: string, value: string): void }>;

/**
 * A ticket in the Pick list's tree, with the tickets under it. A node with tickets under it is a parent: its checkbox picks them, and it is not
 * picked itself. A `context` node is a parent that is not the person's, shown only for its children.
 */
export type TicketNode<T extends ViewTicket = ViewTicket> = Readonly<{ ticket: T; children: readonly TicketNode<T>[]; context?: boolean }>;

export type ViewTicket = Readonly<{
  key: string; title: string; status: string; statusOrder: number; priority: number; project: string | null; parent?: string | null; uploads?: readonly string[];
  /** The keys of its open sub-issues, as the tracker last read them: see `source.ts`. */
  children?: readonly string[];
  /** The state another instance holds it in, when this instance holds no run for it (A11-144): the server sets it (`pick-taken.ts`); absent otherwise. */
  taken?: string;
  /** Why it cannot be queued yet: an open decision, or a screen's behaviour not grilled. The server sets it (`open-decisions.ts`); absent when it can be queued. */
  needsDecision?: Readonly<{ kind: string; reason: string }>;
}>;

/** Whether a filter keeps a ticket. */
export type TicketPredicate = (ticket: ViewTicket) => boolean;

/** How many tickets of a plan filter have a plan, and how many do not. */
export type PlanCounts = Readonly<{ with: number; without: number }>;

/** Why a ticket is missing its plan: the note the card shows, and whether a plan covers it. */
export type MissingPlanNote = Readonly<{ note: string; covered: boolean }>;

/** A parent ticket's checkbox: the keys under it, whether it is ticked, and whether only some are. */
export type ParentTickState = Readonly<{ keys: string[]; checked: boolean; indeterminate: boolean }>;

/** A run status with the label the filter shows for it. */

/** Anything with a pull request address. */
export type UrlHolder = Readonly<{ url: string }>;

/** A run's pull requests: those its outcome names, or else its review, and those it opened. */
export type PullsOwner<T> = Readonly<{ outcome?: Readonly<{ kind: string; prs?: readonly T[] }>; review?: readonly T[]; opened?: readonly T[] }>;

/** A run's pull requests as {@link openPulls} reads them, with the state of each. */
export type OpenPullsOwner<T> = Readonly<{ outcome?: Readonly<{ kind: string; prs?: readonly T[] }>; review?: readonly T[]; opened?: readonly T[]; pullStates?: Readonly<Record<string, string>> }>;
