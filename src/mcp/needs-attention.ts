// @ts-check
/** The needs-attention list: what each module of `attention/` finds in the board's reads, put in one order. */
import { rank, unknown } from "./attention/attention-kinds.ts";
import { boardSignalItems, withoutSignalledHold } from "./attention/board-signal-items.ts";
import { crashedItems } from "./attention/crashed-items.ts";
import { withoutExplainedStalls } from "./attention/explained-stalls.ts";
import { failedRequestItems } from "./attention/failed-requests.ts";
import { withGroupedFilings } from "./attention/filing-items.ts";
import { findingsBacklogItems } from "./attention/findings-backlog.ts";
import { conflictItems, notMergingItems, redItems } from "./attention/finished-pull-items.ts";
import { idleItems } from "./attention/idle-items.ts";
import { ATTENTION_LANES, laneOf } from "./attention/lanes.ts";
import { longWaitItems } from "./attention/long-wait.ts";
import { needsYouItems, trustDefectItems } from "./attention/needs-you-items.ts";
import { notStartingItems } from "./attention/not-starting-items.ts";
import { personCheckItems } from "./attention/person-checks.ts";
import { queueHeldItems } from "./attention/queue/queue-held.ts";
import { queueStalledItems } from "./attention/queue/queue-stalled.ts";
import { repositoryHeldItems } from "./attention/repository-held.ts";
import { askItems } from "./attention/session-ask-items.ts";
import { shortRunWaitingItems } from "./attention/short-run-waiting.ts";
import { MINUTE_MS, STUCK_MINUTES } from "./attention/stuck-limit.ts";
import type { AttentionReads, LanedItem } from "./needs-attention.types.ts";

/**
 * Everything to act on in the board's reads (`asks`, `queue`, `health`, `signals`, `filings`) at `now`, the reads given as `reads`, in lane order (needs you first, a kind this version does not know last of all), within a lane the most urgent kind first, and within a kind the oldest first. PURE.
 * It runs the same pure functions over the same list view as the page, so its words match the page's, and a change to a card changes this list too.
 */
export function attentionItems(reads: AttentionReads, now: number): LanedItem[] {
  const { asks, queue, health } = reads;
  const [{ entries }, signals, filings] = [queue, reads.signals ?? null, reads.filings ?? null];
  const items = [...askItems(asks), ...trustDefectItems(entries, now), ...needsYouItems(entries, now), ...personCheckItems(queue), ...repositoryHeldItems(queue), ...failedRequestItems(queue), ...idleItems(entries, now), ...boardSignalItems(signals), ...crashedItems(entries, now), ...notMergingItems(entries, now), ...notStartingItems(queue, health), ...shortRunWaitingItems(queue, health, now), ...queueHeldItems(queue, health),
    ...(queue.paused === true ? [] : queueStalledItems(entries, now, STUCK_MINUTES * MINUTE_MS)), ...longWaitItems(entries, now), ...conflictItems(entries), ...redItems(entries), ...findingsBacklogItems(filings, now)];
  const laned = withGroupedFilings(withoutSignalledHold(withoutExplainedStalls(items), signals), filings).map((item): LanedItem => ({ ...item, lane: laneOf(item) }));
  return laned.toSorted((a, b) => unknown(a) - unknown(b) || ATTENTION_LANES.indexOf(a.lane) - ATTENTION_LANES.indexOf(b.lane) || rank(a) - rank(b) || (a.since ?? now) - (b.since ?? now));
}
