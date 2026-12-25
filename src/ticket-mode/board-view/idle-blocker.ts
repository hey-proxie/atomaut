// @ts-check
import { waitsOn } from "./pull-status-and-notes.ts";
import { sequencedBlockers } from "./waits-on.ts";
import type { ViewBlocker, ViewEntry } from "./view-types-and-filters.ts";

/** What the board does about an idle blocker: `complete` its ticket, `queue` it, or `read` the bodies of its merged pull requests first, which it does before it does either. */
export type IdleAction = "complete" | "queue" | "read";

/** A ticket In Progress with no run that holds queued runs back: what the board does about it, the tickets it blocks, how many pull requests it links, and the ones that have merged. */
export type IdleBlocker = Readonly<{ key: string; action: IdleAction; blocks: readonly string[]; pulls: number; merged: readonly string[] }>;

/** The tracker's type for a state work has started in: In Progress and the states like it. */
export const STARTED = "started";

/**
 * The queued runs that are sequenced behind the ticket `key`, whether or not it still holds them.
 * @param key the ticket's key
 * @param entries every run on the board
 */
const waitersOf = (key: string, entries: readonly ViewEntry[]): ViewEntry[] =>
  entries.filter((entry) => entry.phase === "queued" && sequencedBlockers(entry).some((blocker) => blocker.key === key));

/**
 * Every ticket that holds queued runs back, is In Progress and has no run, with what the board does about each, in the order the queue first names them. PURE.
 * @param entries every run on the board
 */
export function idleBlockers(entries: readonly ViewEntry[]): IdleBlocker[] {
  const keys = new Set(entries.filter(({ phase }) => phase === "queued").flatMap((entry) => sequencedBlockers(entry).map(({ key }) => key)));
  return [...keys].flatMap((key) => idleBlockerOf(key, entries) ?? []);
}

/**
 * What the board does about the ticket `key`, or null when it takes no action: it has a run on the board, no queued run is sequenced behind it, or the tracker does not hold it In Progress. PURE.
 * A blocker in any other state is a person's: a ticket nobody started is not taken up on a dependent's word. The sweep that acts (`idle-blockers.ts`) and the board's words for the wait (`long-waits.ts`) both read this decision, and the sweep alone knows who holds the ticket in the tracker, so it may leave one this names.
 * @param key the ticket's key
 * @param entries every run on the board
 */
export function idleBlockerOf(key: string, entries: readonly ViewEntry[]): IdleBlocker | null {
  if (entries.some((entry) => entry.ticket.key === key)) return null;
  const waiters = waitersOf(key, entries);
  const blocker = waiters.flatMap((waiter) => sequencedBlockers(waiter)).find((each) => each.key === key);
  if (blocker === undefined || blocker.state !== STARTED) return null;
  const action = actionFor(blocker, waiters, entries);
  const pulls = Object.entries(blocker.pulls ?? {});
  return action === null ? null : { key, action, blocks: waiters.map(({ ticket }) => ticket.key), pulls: pulls.length, merged: pulls.filter(([, state]) => state === "merged").map(([url]) => url) };
}

/**
 * The action for a blocker the board has no run for, or null when it takes none. The tracker completes a ticket on a merge only some of the time, so a ticket whose pull requests have all merged, one of them closing it, is completed. The bodies of its merged pull requests are read first, since a body that says `Partial:` leaves the ticket open.
 * @param blocker the ticket the board has no run for
 * @param waiters the queued runs sequenced behind it
 * @param entries every run on the board
 */
function actionFor(blocker: ViewBlocker, waiters: readonly ViewEntry[], entries: readonly ViewEntry[]): IdleAction | null {
  const states = Object.values(blocker.pulls ?? {});
  const declared = declaredBy(blocker, waiters);
  if (declared.includes(undefined)) return "read";
  const isAllMerged = states.length > 0 && states.every((state) => state === "merged");
  if (isAllMerged && declared.some((each) => each?.kind === "closes")) return "complete";
  return waiters.some((waiter) => waitsOn(waiter, entries).some((held) => held.key === blocker.key)) ? "queue" : null;
}

/**
 * What the merged pull requests of `blocker` declared of its ticket, read from the runs it holds back; a pull request none of them has recorded is unread (undefined). PURE.
 * @param blocker the ticket the board has no run for
 * @param waiters the queued runs sequenced behind it
 */
function declaredBy(blocker: ViewBlocker, waiters: readonly ViewEntry[]) {
  const merged = Object.entries(blocker.pulls ?? {}).filter(([, state]) => state === "merged").map(([url]) => url);
  return merged.map((url) => waiters.map((waiter) => waiter.blockersDeclared?.[url]).find((declared) => declared !== undefined));
}

/**
 * The sentence the board says of the ticket `on` when it has no run: the action it takes, or that it takes none and a person decides. PURE.
 * @param on the ticket's key
 * @param idle what the board does about the ticket, or null when it takes no action
 */
export function idleWords(on: string, idle: IdleBlocker | null): string {
  if (idle === null) return `${on} has no run on the board, so nothing is working on it, and the board takes no action on it: a person decides`;
  if (idle.action === "complete") return `${on} has no run on the board and all ${idle.pulls} of its pull requests have merged, one of them closing it, so the board completes it on its next sweep`;
  if (idle.action === "queue") return `${on} has no run on the board and still has open work, so the board queues it on the saved model on its next sweep, unless a person or another instance holds it`;
  return `${on} has no run on the board, and the board is reading its merged pull requests before it completes or queues it`;
}
