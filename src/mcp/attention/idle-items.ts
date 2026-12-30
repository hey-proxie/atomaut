/** The items for runs whose agent sits idle at its prompt. */
import { IDLE_RESUME_MS } from "../../ticket-mode/background-work/idle-limit.ts";
import type { ViewEntry } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import type { AttentionItem } from "../needs-attention.types.ts";
import { paneWords } from "./dialog-words.ts";

/**
 * Whether `entry`'s agent has sat idle at its prompt, at `now`, past the pool's own limit while its run counts as working (HEY-5): not on a dialog, which is `needs-you`, not out of allowance or held at the host's Claude login, and with no background work it
 * waits on. PURE.
 */
const isIdleAtPrompt = (entry: ViewEntry, now: number): boolean => entry.phase === "running" && entry.idleSince !== undefined && now - entry.idleSince > IDLE_RESUME_MS
  && entry.waiting !== true && entry.allowance === undefined && entry.loginHeld === undefined && entry.idleBackground !== true;

/** Each run of `entries` whose agent sits idle at its prompt at `now`, with how to read its terminal and type into it. PURE. */
export function idleItems(entries: readonly ViewEntry[], now: number): AttentionItem[] {
  return entries.filter((entry) => isIdleAtPrompt(entry, now)).map((entry) => {
    const key = entry.ticket.key;
    const since = entry.idleSince as number;
    return { kind: "idle-at-prompt", key, since, reason: `${key} has sat idle at its prompt since ${new Date(since).toISOString().slice(11, 16)}Z${paneWords(entry)}`,
      act: `pane(key: "${key}") shows it; pane_input(key: "${key}", text: "continue", confirm: true) sends it on` };
  });
}
