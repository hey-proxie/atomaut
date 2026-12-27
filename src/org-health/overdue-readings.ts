import { MAX_NAMED, MS_PER_MINUTE, ORDER_STALL_MINUTES, PANE_PROMPT_MINUTES, SIGNALS, ageText, clear, unknown } from "./thresholds.ts";
import type { Reading } from "./index.types.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import type { OrderStallInput, PanePromptInput } from "./overdue-readings.types.ts";

/**
 * A deferral is not a fault, but one that outlasts the bound is a stall nobody was told of. It is strictly over the bound, as `refusalReport`'s `isOverdue` is, so the signal and the `UNDELIVERED` line agree on the minute.
 * @param given the stalled orders and queues, read for this signal
 * @param given.now the current time, epoch ms
 * @param given.stalled the deferred orders and queued orders, or `null` when the waker's record could not be read
 */
export function orderStallReading({ now, stalled }: OrderStallInput): Reading {
  if (stalled === null) return unknown(SIGNALS.ORDER_STALLED, "the waker's record of deferred orders and queued orders could not be read");
  const over = stalled.filter((s) => now - s.since > ORDER_STALL_MINUTES * MS_PER_MINUTE).toSorted((a, b) => a.since - b.since || a.name.localeCompare(b.name));
  if (over.length === 0) return clear(SIGNALS.ORDER_STALLED);
  const named = over.slice(0, MAX_NAMED).map((s) => `${s.kind === "queue" ? `the queue of ${s.name}` : s.name} (${ageText(s.since, now)})`);
  const more = over.length > MAX_NAMED ? `, and ${over.length - MAX_NAMED} more` : "";
  const key = over.map((s) => `${s.kind}:${s.name}`).toSorted(compareCodeUnits).join(",");
  return { signal: SIGNALS.ORDER_STALLED, status: "tripped", firstTrippedAt: over[0].since + ORDER_STALL_MINUTES * MS_PER_MINUTE,
    discriminator: `${SIGNALS.ORDER_STALLED}@${key}`,
    detail: `${over.length} order(s) or queue(s) have waited over ${ORDER_STALL_MINUTES} min on a session that is busy: ${named.join("; ")}${more}` };
}

/**
 * Codex's working-directory picker and trust prompts wait for a human at a terminal nobody reads, and the pane reports no failure, so the session never started.
 * @param given the panes read for this signal
 * @param given.now the current time, epoch ms
 * @param given.panes the panes at an interactive prompt, or `null` when herdr's panes could not be read
 */
export function panePromptReading({ now, panes }: PanePromptInput): Reading {
  if (panes === null) return unknown(SIGNALS.PANE_AT_PROMPT, "herdr's panes could not be read");
  const over = panes.filter((p) => now - p.since > PANE_PROMPT_MINUTES * MS_PER_MINUTE).toSorted((a, b) => a.since - b.since || a.session.localeCompare(b.session));
  if (over.length === 0) return clear(SIGNALS.PANE_AT_PROMPT);
  const named = over.slice(0, MAX_NAMED).map((p) => `${p.session} (pane ${p.pane}, ${p.prompt}, ${ageText(p.since, now)})`);
  const more = over.length > MAX_NAMED ? `, and ${over.length - MAX_NAMED} more` : "";
  const key = over.map((p) => `${p.session}:${p.pane}`).toSorted(compareCodeUnits).join(",");
  return { signal: SIGNALS.PANE_AT_PROMPT, status: "tripped", firstTrippedAt: over[0].since + PANE_PROMPT_MINUTES * MS_PER_MINUTE,
    discriminator: `${SIGNALS.PANE_AT_PROMPT}@${key}`,
    detail: `${over.length} pane(s) have stood at an interactive prompt for over ${PANE_PROMPT_MINUTES} min: ${named.join("; ")}${more}` };
}

/**
 * Refusals each answer one claim, so their sum is nobody's reading unless something counts them. Ten refusals in the window is a storm, so eleven trip.
 */
export const CLAIM_REFUSAL_STORM_REFUSALS = 10;
/** The window those refusals are counted in. */
export const CLAIM_REFUSAL_STORM_MINUTES = 15;
