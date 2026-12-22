// @ts-check
import { waitedFiles } from "../board-view/overlap-reserve.ts";
import { runActions } from "../board-view/pull-status-and-notes.ts";
import type { Entry, Queue } from "./queue-entries-and-outcomes.ts";
import { sameList } from "./queue-overlap-stack.ts";
import { withoutKeys } from "../../lib/without-keys.ts";

/** What a queued run records of its wait on files, all dropped when the wait ends. */
export const WAIT_FIELDS = ["overlapSince", "reservedSince", "waitedPaths", "waitedUnnamed"] as const;

/** When a pass runs and how long a run waits on files before it holds a reservation (`tickets.overlapReserveMinutes`), both in milliseconds. */
type Clock = Readonly<{ now: number; reserveAfterMs: number }>;

/**
 * The queue with each queued run's {@link WAIT_FIELDS} as of `clock.now` (A11-556): a run that waits on files keeps the time it began to (`overlapSince`, whichever run it waits on, so a change of holder does not begin it
 * again), and holds a reservation (`reservedSince`) once that has lasted `clock.reserveAfterMs`. `waitedPaths` are the files it has waited on since `overlapSince`, a list that only grows, and `waitedUnnamed` says its wait names no file now (HEY-297): together, what its reservation covers. A run that waits on no files, or is not queued, has none of these. Every run is judged against the queue as the pass found it, so two runs that reach
 * the limit together are told apart by when they were queued. The same queue, not a copy, when nothing changed, so a pass that finds the same waits writes nothing. PURE.
 * @param queue the queue as the pass left it
 * @param now the time of this pass
 * @param reserveAfterMs how long a run waits on files before it holds a reservation
 */
export function recordReservations(queue: Queue, now: number, reserveAfterMs: number): Queue {
  let changed = false;
  const entries = queue.entries.map((entry) => {
    const next = recordedAt(entry, queue.entries, { now, reserveAfterMs });
    if (isSameWait(entry, next)) return entry;
    changed = true;
    return next;
  });
  return changed ? { ...queue, entries } : queue;
}

/** Whether `before` and `after`, two records of one run, say the same of its wait on files. PURE. */
const isSameWait = (before: Entry, after: Entry): boolean =>
  before.overlapSince === after.overlapSince && before.reservedSince === after.reservedSince && before.waitedUnnamed === after.waitedUnnamed
  && (before.waitedPaths === undefined) === (after.waitedPaths === undefined) && sameList(before.waitedPaths ?? [], after.waitedPaths ?? []);

/** `entry` with what a run that waits on files records as of `clock`, judged against the queue `entries`, or without it when it waits on none. PURE. */
function recordedAt(entry: Entry, entries: readonly Entry[], clock: Clock): Entry {
  if (!waitsOnFiles(entry, entries)) return withoutKeys(entry, ...WAIT_FIELDS);
  const since = entry.overlapSince ?? clock.now;
  const reserved = entry.reservedSince ?? (clock.now - since >= clock.reserveAfterMs ? clock.now : undefined);
  const { files, unnamed } = waitedFiles(entry, entries);
  const waitedPaths = [...new Set([...(entry.waitedPaths ?? []), ...files])];
  return { ...withoutKeys(entry, ...WAIT_FIELDS), overlapSince: since, ...(reserved === undefined ? {} : { reservedSince: reserved }), waitedPaths, ...(unnamed ? { waitedUnnamed: true as const } : {}) };
}

/** Whether the queued run `entry` waits on files alone: Blocked on an overlap, or held by a reservation, and on no ticket that blocks it nor on its plan, which is what Start anyway can pass. `entries` is the queue. PURE. */
const waitsOnFiles = (entry: Entry, entries: readonly Entry[]): boolean => entry.phase === "queued" && runActions(entry, undefined, entries).includes("start-anyway");
