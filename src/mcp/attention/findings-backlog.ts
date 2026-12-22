// @ts-check
/**
 * `needs_attention`'s one item for held findings that pile up (HEY-265): 85 groups were once held on one board, some for 4 days, and only a count said so. It is the managing agent's to act on, so it is in `watching` and never in
 * `needs-you`. It is worked out at each read and stored nowhere, so it clears by itself once the backlog has drained. PURE.
 */
import type { FilingGroupView, FilingsView } from "../../ticket-mode/board-filing/route.ts";
import type { AttentionItem } from "../needs-attention.ts";
import { agoWords, oneLine } from "../cap.ts";

/** How many groups may be held, and how long the oldest may wait, before the item is raised: it takes more than either. */
export const BACKLOG_GROUPS = 15;
export const BACKLOG_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * The backlog item, or none while few findings are held and none has waited long, or when the held filings could not be read. A finding held for an escalation item is listed under needs you by itself, and is not counted.
 * @param filings what `GET /api/filings` answered, or null when it could not be read
 * @param now the time (ms)
 */
export function findingsBacklogItems(filings: FilingsView | null, now: number): AttentionItem[] {
  const held = (filings?.groups ?? []).filter(({ state, why }) => state === "held" && why !== "escalation");
  if (held.length === 0) return [];
  const oldest = held.reduce((best, group) => (seenAt(group, now) < seenAt(best, now) ? group : best));
  if (held.length <= BACKLOG_GROUPS && now - seenAt(oldest, now) <= BACKLOG_AGE_MS) return [];
  const count = held.length === 1 ? "1 filing group is held" : `${held.length} filing groups are held`;
  return [{ kind: "findings-backlog", key: null, since: oldest.since, lane: "watching",
    reason: `${count}; the oldest, "${oneLine(oldest.title, 100)}" (${oldest.id}), has waited ${agoWords(seenAt(oldest, now), now)}`,
    act: "filings lists them in the order they are filed; filing_release(ids: [\"…\"], confirm: true) files some now; filing_dismiss(ids: [\"…\"], reason: \"…\", confirm: true) drops some" }];
}

/**
 * Since when `group` has waited, a group of unknown age counting as new. PURE.
 * @param group the held filings that say one thing
 * @param now the time (ms)
 */
const seenAt = (group: FilingGroupView, now: number): number => group.since ?? now;
