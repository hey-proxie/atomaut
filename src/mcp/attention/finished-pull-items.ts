/** The items for the open pull requests of finished runs: in conflict, red, or approved and not merging. */
import { pullLabel } from "../../ticket-mode/board-view/pull-label.ts";
import { heldRemovals, mergeNote, notMergingLine } from "../../ticket-mode/board-view/pull-requests/not-merging.ts";
import { outOfQueuePulls, outOfQueueWords } from "../../ticket-mode/board-view/pull-requests/out-of-queue.ts";
import type { OutOfQueuePull } from "../../ticket-mode/board-view/pull-requests/out-of-queue.types.ts";
import { conflictingPulls, conflictNote } from "../../ticket-mode/board-view/pull-requests/pull-conflict.ts";
import { cancelledStopNote } from "../../ticket-mode/board-view/run-reason.ts";
import type { ViewEntry } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import { openPulls } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import { respondRefusalFor } from "../../ticket-mode/plan-stops/start-calls.ts";
import { heldNote, WAYS_OUT } from "../../ticket-mode/queue-mends/held-removals.ts";
import type { AttentionItem } from "../needs-attention.types.ts";
import type { FoundPulls, PullAddress } from "./finished-pull-items.types.ts";
import { MINUTE_MS, STUCK_MINUTES } from "./stuck-limit.ts";

/** The call that starts a round on `entry`'s pull requests, followed by `purpose`, or, when the board would refuse it, why. PURE. */
const respondAct = (entry: ViewEntry, purpose = ""): string => {
  const refusal = respondRefusalFor(entry);
  return refusal === null ? `respond(key: "${entry.ticket.key}")${purpose}` : `no board action: ${refusal}`;
};

/**
 * Each finished run with an open pull request that conflicts with its base, in the card's words. PURE.
 * @param entries the view entries of the board's queue
 */
export const conflictItems = (entries: readonly ViewEntry[]): AttentionItem[] =>
  entries.filter((entry) => conflictingPulls(entry).length > 0).map((entry) => ({ kind: "pull-conflict", key: entry.ticket.key,
    reason: conflictNote(entry) ?? conflictingPulls(entry).map(({ url }) => `${pullLabel(url)} conflicts`).join("; "), since: entry.finishedAt ?? null, act: respondAct(entry) }));

/**
 * Each finished run with an open pull request whose required checks failed at its head. PURE.
 * @param entries the view entries of the board's queue
 */
export function redItems(entries: readonly ViewEntry[]): AttentionItem[] {
  return entries.filter((entry) => entry.phase === "finished").flatMap((entry) => {
    const red = openPulls(entry).flatMap(({ url }) => {
      const checks = entry.pullHeads?.[url]?.red ?? [];
      return checks.length === 0 ? [] : `${pullLabel(url)} is red: ${checks.join(", ")}`;
    });
    return red.length === 0 ? [] : { kind: "pull-red", key: entry.ticket.key, reason: red.join("; "), since: entry.finishedAt ?? null, act: respondAct(entry) } as const;
  });
}

/**
 * Each finished run with an approved pull request out of the merge queue for more than {@link STUCK_MINUTES}: green and unqueued, held behind a cancelled run, armed and BLOCKED with checks that have not passed, or not armed (A11-481); in the
 * card's words where it has them. PURE.
 * The card does not count an approved pull request armed and BLOCKED on a check that never finished, so `outOfQueuePulls` lists it.
 * @param entries the view entries of the board's queue
 * @param now the current time in ms
 */
export function notMergingItems(entries: readonly ViewEntry[], now: number): AttentionItem[] {
  return entries.filter((entry) => entry.phase === "finished").flatMap((entry) => {
    const stuck = openPulls(entry).filter(({ url }) => isStuckPull(entry, url, now));
    const outOfQueue = outOfQueuePulls(entry, now, STUCK_MINUTES).filter(({ url }) => stuck.every((pull) => pull.url !== url));
    if (stuck.length === 0 && outOfQueue.length === 0) return [];
    return notMergingItem(entry, { stuck, outOfQueue }, now);
  });
}

/** The item for `entry` with its pull requests not merging at `now`, those `stuck` and those only `outOfQueue`: one held after its removals is named by its hold, which no person is asked to act on. PURE. */
function notMergingItem(entry: ViewEntry, { stuck, outOfQueue }: FoundPulls, now: number): AttentionItem {
  const since = Math.min(...stuck.map(({ url }) => entry.pullHeads?.[url]?.unmergedSince ?? entry.finishedAt ?? now), ...outOfQueue.map((pull) => pull.since));
  const held = [...stuck, ...outOfQueue].flatMap(({ url }) => heldWords(entry, url));
  const isUnheld = ({ url }: PullAddress): boolean => heldRemovals(entry, url) === undefined;
  const others = { stuck: stuck.filter(isUnheld), outOfQueue: outOfQueue.filter(isUnheld) };
  const item = { kind: "not-merging", key: entry.ticket.key, since } as const;
  if (others.stuck.length + others.outOfQueue.length === 0) return { ...item, reason: held.join("; "), act: `no board action is needed: ${WAYS_OUT}` };
  const note = entry.mergeNote ?? mergeNote(entry, now);
  const reason = [notMergingWords(entry, others.stuck, others.outOfQueue), ...held].join("; ");
  return { ...item, reason, act: note === null ? respondAct(entry, " to start a round on it") : `no board action: ${note}` };
}

/** The words of the hold after removals on the pull request at `url` of the run `entry`, if it has one. PURE. */
function heldWords(entry: ViewEntry, url: string): string[] {
  const record = heldRemovals(entry, url);
  return record === undefined ? [] : [`${pullLabel(url)}: ${heldNote(record.removals, record)}`];
}

/**
 * Whether an open pull request of a finished run is approved and stuck: out of the merge queue past the limit, or held behind a cancelled run the board stopped rerunning (A11-403). PURE.
 * @param entry the card of a finished run
 * @param url the address of one of its open pull requests
 * @param now the current time in ms
 */
function isStuckPull(entry: ViewEntry, url: string, now: number): boolean {
  const head = entry.pullHeads?.[url];
  if (head === undefined || !(head.review === "approved" || head.approved)) return false;
  const isUnmergedLong = head.unmergedSince !== undefined && now - head.unmergedSince > STUCK_MINUTES * MINUTE_MS;
  return isUnmergedLong || entry.cancelledRerunStopped?.[url] !== undefined;
}

/**
 * The words for the pull requests found the old way, the card's when it has them, joined to the out-of-queue words for each found only the new way (A11-481), so one pull request is named once. PURE.
 * @param entry the card of the finished run
 * @param stuck the open pull requests found stuck
 * @param outOfQueue the pull requests found out of the merge queue, only the new way
 */
function notMergingWords(entry: ViewEntry, stuck: ReturnType<typeof openPulls>, outOfQueue: readonly OutOfQueuePull[]): string {
  const found = stuck.length === 0 ? [] : [cancelledStopNote(entry) ?? notMergingLine(entry) ?? stuck.map(({ url }) => `${pullLabel(url)} is approved and not merging`).join("; ")];
  return [...found, ...outOfQueue.map(outOfQueueWords)].join("; ");
}
