/** PURE: the functions here only compute from their arguments. */
import { headlineOf, queueChoiceLabel } from "../new-ticket/new-ticket-model.ts";
import type { Run } from "../new-ticket/use-writer-runs.types.ts";
import type { EmptyCopy, FilterOption, Notification, NotificationFilter, Queueing, QueueReading } from "./notifications-model.types.ts";

export const FILTERS: readonly FilterOption[] = [
  { id: "all", label: "All" },
  { id: "succeeded", label: "Succeeded" },
  { id: "failed", label: "Failed" },
];

/** The amber note's words when a run recorded no reason, as a request stopped by an older board did. */
const NOT_QUEUED = "Written, but not queued. They are in the backlog.";

/** No queue read yet, on a board that does not plan. */
export const NO_QUEUE: QueueReading = { keys: null, planner: false };

/**
 * Why tickets a run queued are not all on the queue now: a person took them off, or they were worked and cleared.
 * @param keys the keys of the tickets the run queued that the queue no longer holds
 */
const noLongerQueued = (keys: readonly string[]): string =>
  `Queued when the request finished, but ${keys.join(", ")} ${keys.length === 1 ? "is" : "are"} no longer on the queue.`;

/**
 * The notifications of the requests the board lists: each finished one, a new arrival first and then the newest finished first. A request still under way is no notification.
 * @param runs the requests the board lists
 * @param fresh the ids of the requests that arrived while the page was open
 * @param queue the board's reading of the queue, which says which tickets are queued
 */
export function notificationsOf(runs: readonly Run[], fresh: ReadonlySet<string>, queue: QueueReading = NO_QUEUE): readonly Notification[] {
  const finished = runs.filter((run) => run.phase === "finished").map((run) => ({ ...writerNotificationOf(run, queue), fresh: fresh.has(run.id) }));
  return finished.map((item, at) => ({ item, at })).toSorted((a, b) => Number(b.item.fresh) - Number(a.item.fresh) || (b.item.at ?? -1) - (a.item.at ?? -1) || b.at - a.at).map(({ item }) => item);
}

/**
 * A finished request as a notification, not yet marked new: done is succeeded, anything else that finished is failed (a request stopped on the board finishes with a failure).
 * @param run the finished request
 * @param queue the board's reading of the queue, which says which tickets are queued
 */
export function writerNotificationOf(run: Run, queue: QueueReading = NO_QUEUE): Notification {
  return {
    id: run.id, kind: "writer", outcome: run.status === "failed" ? "failed" : "succeeded", at: run.finishedAt ?? null, headline: headlineOf(run), text: run.request,
    failure: run.status === "failed" ? (run.failure ?? null) : null, tickets: run.tickets, queuedKeys: new Set(run.tickets.map(({ key }) => key).filter((key) => queue.keys?.has(key) === true)),
    queueing: queueingOf(run, queue), note: noteOf(run), fresh: false,
  };
}

/**
 * The line under a request's text: that a retry mended it (HEY-691), and what a request that found nothing to file said; null for any other request.
 * @param run the finished request
 */
function noteOf(run: Run): string | null {
  const nothing = nothingNoteOf(run);
  if (run.mendedBy === undefined) return nothing;
  return nothing === null ? "Failed first, then filed on its retry" : `Failed first; its retry found ${nothing.replace("Nothing", "nothing")}`;
}

/**
 * The line under a request that found nothing to file (HEY-555): why, on one line, and the existing tickets by key; null for any other request.
 * @param run the finished request
 * @param run.nothingToFile what it found, when there was nothing to file
 */
function nothingNoteOf({ nothingToFile }: Run): string | null {
  if (nothingToFile === undefined) return null;
  const { reason, tickets } = nothingToFile;
  const existing = tickets.length === 0 ? "" : ` Existing: ${tickets.join(", ")}`;
  return `Nothing to file: ${reason.replaceAll(/\s+/g, " ").trim()}${existing}`;
}

/**
 * How a finished request's queueing went, from the live queue: queued once it holds every one of the request's tickets, however they got there (the run, the note's button,
 * or a person on the Tickets page). Otherwise the amber note, with the keys the queue does not hold: the run's recorded reason, or, for a run that recorded it queued them, that they are
 * no longer on the queue. Null for a request that kept its tickets in the backlog or filed none, and while the queue has not been read, so nothing is said that the queue may contradict.
 * @param run the finished request whose queueing is read
 * @param reading the board's reading of the queue
 * @param reading.keys the keys the live queue holds (inQueue), or null before it is read
 * @param reading.planner whether the board plans, which says "plan first"
 */
export function queueingOf(run: Pick<Run, "queueAfter" | "afterWriting" | "tickets">, { keys: inQueue, planner }: QueueReading): Queueing | null {
  const after = run.queueAfter;
  if (inQueue === null || after === undefined || run.tickets.length === 0) return null;
  const waiting = run.tickets.map(({ key }) => key).filter((key) => !inQueue.has(key));
  if (waiting.length === 0) {
    const count = run.tickets.length;
    return { queued: true, text: `${count} ${count === 1 ? "ticket" : "tickets"} queued with ${queueChoiceLabel({ ...after, plan: after.plan && planner })}.` };
  }
  return { queued: false, reason: notQueuedReason(run.afterWriting, waiting), keys: waiting, choice: after };
}

/**
 * The amber note's reason for `waiting`, the keys the queue does not hold: the run's own, that they are no longer on the queue when it queued them, or the plain words when it recorded none.
 * @param recorded the reason the run recorded, or undefined when it recorded none
 * @param waiting the keys the queue does not hold
 */
function notQueuedReason(recorded: Run["afterWriting"], waiting: readonly string[]): string {
  if (recorded === undefined) return NOT_QUEUED;
  if ("queued" in recorded) return noLongerQueued(waiting);
  return recorded.notQueued;
}

export const filtered = (items: readonly Notification[], filter: NotificationFilter): readonly Notification[] => (filter === "all" ? items : items.filter((item) => item.outcome === filter));

/**
 * The count on each filter tab.
 * @param items the notifications the counts are taken from
 */
export const countsOf = (items: readonly Notification[]): Readonly<Record<NotificationFilter, number>> => ({
  all: items.length, succeeded: filtered(items, "succeeded").length, failed: filtered(items, "failed").length,
});

/** How long ago `at` was at `now`, as the boards write it: "just now", "14 min ago", "1 h ago", "yesterday", "3 d ago". */
const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;

/**
 * The name of the button that clears one: its outcome and age, which is how a person tells the items apart.
 * @param item the notification the button clears
 * @param now the time now, in milliseconds
 */
export const clearLabelOf = (item: Notification, now: number): string => `Clear notification: ${item.outcome === "failed" ? "failed" : "done"}, ${agoOf(item.at, now)}`;

export function agoOf(at: number | null, now: number): string {
  if (at === null) return "earlier";
  const minutes = Math.max(0, Math.floor((now - at) / MINUTE_MS));
  if (minutes < 1) return "just now";
  if (minutes < MINUTES_PER_HOUR) return `${minutes} min ago`;
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  if (hours < HOURS_PER_DAY) return `${hours} h ago`;
  const days = Math.floor(hours / HOURS_PER_DAY);
  return days === 1 ? "yesterday" : `${days} d ago`;
}

/**
 * The name of the bell: how many finished requests are listed.
 * @param count how many finished requests are listed
 */
export const bellLabelOf = (count: number): string => `Notifications, ${count}`;

/**
 * What the panel says when it has nothing to list: all caught up when nothing is held, else that the chosen filter has nothing.
 * @param filter the filter the panel shows
 * @param total how many notifications there are in all, before the filter
 */
export function emptyOf(filter: NotificationFilter, total: number): EmptyCopy {
  if (total === 0) return { title: "You are all caught up", note: "Results from the ticket writer arrive here, with what each one filed or why it failed." };
  if (filter === "succeeded") return { title: "No succeeded notifications", note: "Nothing has finished successfully since these were last cleared." };
  return { title: "No failed notifications", note: "Nothing has failed since these were last cleared." };
}

/**
 * The ids of the requests that finished while the page was open: those `before` held unfinished and `runs` now holds finished. `before` is the ids of the requests under way at the last look.
 * A request the page first saw finished is not new, so a reload marks nothing.
 */
export function arrivedOf(before: ReadonlySet<string>, runs: readonly Run[]): readonly string[] {
  return runs.filter((run) => run.phase === "finished" && before.has(run.id)).map((run) => run.id);
}

/**
 * The ids of the requests under way.
 * @param runs the requests the board lists
 */
export const underWayOf = (runs: readonly Run[]): ReadonlySet<string> => new Set(runs.filter((run) => run.phase !== "finished").map((run) => run.id));
