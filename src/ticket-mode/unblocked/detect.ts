// @ts-check
/**
 * Which tickets the board queues once their last blocker is done, and which it lists as `unblocked-idle` (HEY-171). PURE.
 *
 * THE DECISIONS ARE HERE; `sweep.ts` reads the tracker and the queue, asks them, and acts. A ticket is SEEN: with an open blocker (`blocked`), then with every blocker done (`idle`). The board queues a ticket it saw blocked and now sees
 * unblocked, because that ticket was filed to wait for exactly that, and lists a ticket it never saw blocked (its blocker completed while the board was down, or before this release) after {@link UNBLOCKED_IDLE_MS}, since queuing every Backlog
 * ticket with no open blocker on a first read would start work nobody asked for.
 */
import { isOpenBlocker } from "../idle-fill/detect.ts";
import type { Blocker, Ticket } from "../ticket-source/source.ts";

/** How long a ticket whose blockers are all done may sit neither queued nor running before `needs_attention` lists it, in ms: the ticket's own 15 minutes. It is not a setting. */
export const UNBLOCKED_IDLE_MS = 15 * 60_000;

/** How long the sweep leaves the tracker alone after a read, in ms, unless a pull request merged since: the board refreshes each minute, and the tracker is not asked as often. */
export const READ_EVERY_MS = 5 * 60_000;

/** The states of a ticket that has not started, by type: the ones a ticket waiting for its blockers is in. */
const STARTABLE_TYPES: ReadonlySet<string> = new Set(["backlog", "unstarted"]);

/** What the sweep has seen, by ticket key, each with the time (ms) it was first seen so: with an open blocker, and with all its blockers done and on no queue. */
export type Seen = Readonly<{ blocked: Readonly<Record<string, number>>; idle: Readonly<Record<string, number>> }>;

/** Nothing seen yet. */
export const NONE_SEEN: Seen = { blocked: {}, idle: {} };

/** A ticket the tracker listed with the tickets that block it. */
export type Listed = Readonly<{ ticket: Ticket; blockers: readonly Blocker[] }>;

/** What one reading decides: what is seen now, and the tickets to queue. */
export type Reading = Readonly<{ seen: Seen; toQueue: readonly string[] }>;

/** What a reading reads from the tracker: the tickets it listed with their blockers, the keys of those on the board, and the instance's ticket label. */
export type Tracker = Readonly<{ listed: readonly Listed[]; onBoard: ReadonlySet<string>; label: string }>;

/** Where one followed ticket stands: since when it has been blocked, and since when idle, and whether it is to be queued. A ticket seen blocked keeps that mark until it is queued, so one the board could not queue yet is tried again at the next reading. */
type Standing = Readonly<{ key: string; blocked?: number; idle?: number; toQueue: boolean }>;

/**
 * One reading of the tracker: what the sweep sees now of each ticket it follows, and which of them to queue. A followed ticket with an open blocker is `blocked` (kept from the time it was first seen); one with every blocker done that was
 * `blocked` is to be queued, and is `idle` from now (and stays `blocked` until {@link queued}); one with every blocker done that was never seen blocked is `idle` from the time it was first seen. A ticket that is on the board, no longer listed, or has no blockers is neither. PURE.
 * @param before what the sweep had seen
 * @param tracker what the tracker listed
 * @param now the time of the reading (ms)
 */
export function observe(before: Seen, tracker: Tracker, now: number): Reading {
  const followed = tracker.listed.filter(({ ticket }) => isFollowed(ticket, tracker.label) && !tracker.onBoard.has(ticket.key));
  const standings = followed.map((each) => standingOf(each, before, now));
  return { seen: { blocked: timesOf(standings, (standing) => standing.blocked), idle: timesOf(standings, (standing) => standing.idle) }, toQueue: standings.filter(({ toQueue }) => toQueue).map(({ key }) => key) };
}

/**
 * Whether the board follows `ticket` for its blockers: it carries the instance's ticket label, has not started, and is not a parent with open sub-issues, which is queued as those. A ticket with `do not queue` is followed too, so that
 * `needs_attention` can say a person parked it. PURE.
 * @param ticket the ticket as the tracker lists it
 * @param label the instance's ticket label
 */
export function isFollowed(ticket: Ticket, label: string): boolean {
  const names = (ticket.labels ?? []).map(({ name }) => name.trim().toLowerCase());
  return names.includes(label.trim().toLowerCase()) && ticket.statusType !== undefined && STARTABLE_TYPES.has(ticket.statusType) && (ticket.children ?? []).length === 0;
}

/**
 * Where one followed ticket stands in a reading. PURE.
 * @param listed the ticket and its blockers
 * @param before what the sweep had seen
 * @param now the time of the reading (ms)
 */
function standingOf(listed: Listed, before: Seen, now: number): Standing {
  const { blockers, ticket: { key } } = listed;
  if (blockers.some(isOpenBlocker)) return { key, blocked: before.blocked[key] ?? now, toQueue: false };
  if (!allDone(blockers)) return { key, toQueue: false };
  return { key, idle: before.idle[key] ?? now, blocked: before.blocked[key], toQueue: before.blocked[key] !== undefined && blockers.some(({ state }) => state === "completed") };
}

/**
 * Whether every one of `blockers` is done, and there is at least one. A ticket whose blockers were all canceled is done waiting but never queued by the board, since no merge freed it. PURE.
 * @param blockers the tickets that block a ticket
 */
export const allDone = (blockers: readonly Blocker[]): boolean => blockers.length > 0 && !blockers.some(isOpenBlocker);

/**
 * The time each standing's ticket was first seen as `since` reads it, by key; a ticket `since` has none for is left out. PURE.
 * @param standings where the followed tickets stand
 * @param since reads the time a standing was first seen in one way
 */
const timesOf = (standings: readonly Standing[], since: (standing: Standing) => number | undefined): Record<string, number> =>
  Object.fromEntries(standings.flatMap((standing) => { const time = since(standing); return time === undefined ? [] : [[standing.key, time]]; }));

/**
 * `seen` with `key` no longer seen: it was queued, so its blockers are not what it waits on. PURE.
 * @param seen what the sweep has seen
 * @param key the ticket queued
 */
export const queued = (seen: Seen, key: string): Seen => ({ blocked: without(seen.blocked, key), idle: without(seen.idle, key) });

/**
 * `record` without `key`. PURE.
 * @param record times by ticket key
 * @param key the key to leave out
 */
const without = (record: Readonly<Record<string, number>>, key: string): Record<string, number> => Object.fromEntries(Object.entries(record).filter(([each]) => each !== key));

/**
 * The tickets that have been `idle` for more than {@link UNBLOCKED_IDLE_MS} at `now`, each with the time it was first seen so, oldest first. At exactly the limit a ticket is not listed yet. PURE.
 * @param seen what the sweep has seen
 * @param now the time (ms)
 */
export const idleTooLong = (seen: Seen, now: number): ReadonlyArray<Readonly<{ key: string; since: number }>> =>
  Object.entries(seen.idle).filter(([, since]) => now - since > UNBLOCKED_IDLE_MS).map(([key, since]) => ({ key, since })).sort((a, b) => a.since - b.since || a.key.localeCompare(b.key));
