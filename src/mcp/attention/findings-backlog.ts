// @ts-check
/**
 * `needs_attention`'s one item for held findings that pile up (HEY-265): 85 groups were once held on one board, some for 4 days, and only a count said so. It is the managing agent's to act on, so it is in `watching` and never in
 * `needs-you`. It is worked out at each read and stored nowhere, so it clears by itself once the backlog has drained. PURE.
 */
import type { Chain } from "../../ticket-mode/board-filing/descent/chains.types.ts";
import { isNeverDrained } from "../../ticket-mode/board-filing/held/held.ts";
import type { FilingGroupView, FilingsView } from "../../ticket-mode/board-filing/route.types.ts";
import { agoWords, oneLine } from "../cap.ts";
import type { AttentionItem } from "../needs-attention.types.ts";

/** How many groups may be held, and how long the oldest may wait, before the item is raised: it takes more than either. */
export const BACKLOG_GROUPS = 15;
export const BACKLOG_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * The backlog item, or none while few findings are held and none has waited long, or when the held filings could not be read. A finding held for an escalation item is listed under needs you by itself, and one seen on one page or in one reading only (HEY-523), or gathered for a rule (HEY-609), never drains, so none of them is counted.
 * @param filings what `GET /api/filings` answered, or null when it could not be read
 * @param now the time (ms)
 */
export function findingsBacklogItems(filings: FilingsView | null, now: number): AttentionItem[] {
  return [...heldItems(filings, now), ...(filings?.chains ?? []).map(chainItem)];
}

/** The most keys a chain's item names. */
const CHAIN_KEYS = 10;

/**
 * The one item of a chain of parked findings (HEY-324). PURE.
 * @param chain a root's parked tickets that wait
 */
function chainItem(chain: Chain): AttentionItem {
  const { root, generations, keys, newest, since } = chain;
  const named = keys.slice(0, CHAIN_KEYS);
  const more = keys.length === named.length ? "" : ` and ${keys.length - named.length} more`;
  return { kind: "findings-backlog", key: null, since, lane: "watching", target: `chain:${root}`,
    reason: `${root}'s findings are ${generations} generations deep on one subject; ${keys.length} ${keys.length === 1 ? "waits" : "wait"} in the backlog and ${keys.length === 1 ? "is" : "are"} not queued: ${named.join(", ")}${more}. Newest: "${oneLine(newest, 100)}"`,
    act: `queue(keys: [${named.map((key) => `"${key}"`).join(", ")}]) starts the ones you want; leave the rest` };
}

/**
 * The held filings' item, or none. PURE.
 * @param filings what `GET /api/filings` answered, or null
 * @param now the time (ms)
 */
function heldItems(filings: FilingsView | null, now: number): AttentionItem[] {
  const held = (filings?.groups ?? []).filter(({ state, why }) => state === "held" && why !== "escalation" && !isNeverDrained(why));
  if (held.length === 0) return [];
  const oldest = held.toSorted((first, second) => seenAt(first, now) - seenAt(second, now))[0];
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
