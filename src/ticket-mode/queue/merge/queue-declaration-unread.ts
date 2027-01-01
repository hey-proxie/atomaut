/**
 * The board's record that the read of a merged run's declaration failed or is overdue (`declarationUnread`, HEY-408), which puts the run in the Needs-you lane. {@link recordDeclared} drops it once the bodies are read.
 */
import type { MergedRunEvent } from "../../after-merge/due/installed.types.ts";
import { hasOwnReason, isDeclarationUnread } from "../../board-view/waits/declaration-wait.ts";
import { type Entry, find, type Queue, replace } from "../queue-entries-and-outcomes.ts";
import { logEvent, logOf, shortReason } from "../run-log.ts";
import type { UnreadRecord } from "./queue-declaration-unread.types.ts";
import { mergedPullUrls } from "./queue-declarations.ts";

/** How long a declaration may stay unread before a person is told: the board reads it again by itself, so a person is asked for nothing sooner (HEY-692). */
export const DECLARATION_OVERDUE_MS = 60 * 60_000;

/**
 * Record that `key`'s declaration could not be read, and why. The first record is logged as needing a person, and a later one only replaces the words, keeping the merge's time. A run that is not waiting for the read, or that needs a person for its own reason, is left as it is. PURE.
 * @param queue the queue holding the run
 * @param key the key of the run's ticket
 * @param options why the read failed or is overdue, and the time of the record
 * @param options.why one line that says why
 * @param options.now the time the event is logged at
 */
export function recordDeclarationUnread(queue: Queue, key: string, { why, now }: UnreadRecord): Queue {
  const entry = find(queue, key);
  if (entry === undefined || !isNewRecord(entry, why)) return queue;
  const since = entry.declarationUnread?.since ?? mergedSince(queue, entry) ?? now;
  const recorded = replace(queue, key, (each) => ({ ...each, declarationUnread: { since, why } }));
  return entry.declarationUnread === undefined ? logEvent(recorded, key, { at: now, body: { kind: "needs-you", reason: shortReason(why) ?? why } }) : recorded;
}

/** Whether `why` is news about `entry`: it waits for the read, or its record says other words, and it needs no person for its own reason. PURE. */
const isNewRecord = (entry: Entry, why: string): boolean => isDeclarationUnread(entry) && !hasOwnReason(entry) && entry.declarationUnread?.why !== why;

/**
 * When the run's last pull request merged, since its bodies can be read only after that; when the log holds no merge, when the run finished. PURE.
 * @param queue the queue holding the run and its log
 * @param entry the finished run
 */
export function mergedSince(queue: Queue, entry: Entry): number | undefined {
  const merged = new Set(mergedPullUrls(entry));
  const times = logOf(queue, entry.ticket.key).flatMap((event) => (event.kind === "merged" && merged.has(event.url) ? mergeTimeOf(event) : []));
  return times.length === 0 ? entry.finishedAt : Math.max(...times);
}

/**
 * When the hour of {@link DECLARATION_OVERDUE_MS} starts: the later of the merge and the time the board recorded it, so a merge found late is still read for an hour. Both are on the queue, so a restart
 * starts no new hour. PURE.
 * @param queue the queue holding the run and its log
 * @param entry the finished run
 */
export function overdueStart(queue: Queue, entry: Entry): number | undefined {
  const merged = new Set(mergedPullUrls(entry));
  const recorded = logOf(queue, entry.ticket.key).flatMap((event) => (event.kind === "merged" && merged.has(event.url) ? [Math.max(mergeTimeOf(event), event.at)] : []));
  return recorded.length === 0 ? mergedSince(queue, entry) : Math.max(...recorded);
}

/**
 * When the event says its pull request merged: the code host's time, or else when the board logged it. PURE.
 * @param event a `merged` event of the run log
 */
const mergeTimeOf = (event: MergedRunEvent): number => (event.mergedAt ? Date.parse(event.mergedAt) : event.at);
