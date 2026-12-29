import type { QueueChoice } from "../new-ticket/new-ticket-model.types.ts";
import type { Run } from "../new-ticket/use-writer-runs.types.ts";

/** What a notification is about. Today only a finished ticket-writer request is one; another kind is added with a mapper beside `writerNotificationOf`, and the panel draws it unchanged. */
export type NotificationKind = "writer";

/** How a notification ends: succeeded, or failed. */
export type NotificationOutcome = "succeeded" | "failed";

/** A ticket a notification says was filed. */
export type FiledTicket = Run["tickets"][number];

/** One entry of the panel. `at` is when it finished, or null for one the board kept no time for. `failure` is the reason it failed, in the backend's own words. */
export type Notification = Readonly<{
  id: string;
  kind: NotificationKind;
  outcome: NotificationOutcome;
  at: number | null;
  /** "Ticket writer · sonnet/high · Quick": who produced it. */
  headline: string;
  /** What was asked. */
  text: string;
  failure: string | null;
  tickets: readonly FiledTicket[];
  /** Why the request filed nothing (HEY-555), or null. */
  note: string | null;
  /** The keys of its tickets the live queue holds, each marked Queued (A11-420): a ticket queued by the run, by the note's button, or by hand. */
  queuedKeys: ReadonlySet<string>;
  /** How the queueing a request asked for went (A11-420), or null for a request that kept its tickets in the backlog. */
  queueing: Queueing | null;
  /** Arrived while this page was open: marked New. */
  fresh: boolean;
}>;

/**
 * How a request's queueing went (A11-420): its tickets queued, said with what they were queued on, or not, with the run's recorded reason and the keys "Queue them" sends, on the
 * choice the request was stamped with.
 */
export type Queueing = Readonly<{ queued: true; text: string } | { queued: false; reason: string; keys: readonly string[]; choice: QueueChoice }>;

/** The filters of the panel: all, succeeded, or failed. */
export type NotificationFilter = "all" | "succeeded" | "failed";

/** One filter tab: its id and its label. */
export type FilterOption = Readonly<{ id: NotificationFilter; label: string }>;

/** What the board reads to tell a request's queueing (A11-420): the keys the live queue holds, or null before the queue is read, and whether the board plans, which says "plan first". */
export type QueueReading = Readonly<{ keys: ReadonlySet<string> | null; planner: boolean }>;

/** What the panel says when it has nothing to list: its title and its note. */
export type EmptyCopy = Readonly<{ title: string; note: string }>;
