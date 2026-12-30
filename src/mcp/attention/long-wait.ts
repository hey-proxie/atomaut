// @ts-check
/**
 * `needs_attention`'s long-wait item (HEY-114): a running run, idle in the wait, whose `working` outcome declared an `until` more than {@link LONG_WAIT_MINUTES} minutes ahead. On 2026-12-15 a worker declared a 6-hour wait for a measurement
 * that was clear after a third of it, and the card read `waiting`: the stall rule only reads the pane. This is a question for a person or the owner, not a stall: the board lists the wait and cuts none. PURE.
 */
import type { ViewEntry } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import { isWaitingOnPerson } from "../../ticket-mode/board-view/waits/person-wait.ts";
import type { AttentionItem } from "../needs-attention.types.ts";

/** How far ahead a declared `until` may be before the wait is listed: an hour. */
export const LONG_WAIT_MINUTES = 60;
const MINUTE_MS = 60_000;

/**
 * One item for each run of `entries` that is running with a declared `until` more than {@link LONG_WAIT_MINUTES} minutes after `now`. Only a declared `until` counts: the 3 hours the board gives a `working` with none is its own
 * default, not the worker's word. A run in a wait on the person's session is a `session-ask` already, and is listed once. PURE.
 */
export function longWaitItems(entries: readonly ViewEntry[], now: number): AttentionItem[] {
  return entries.flatMap((entry) => {
    const until = declaredUntil(entry);
    if (until === null || until - now <= LONG_WAIT_MINUTES * MINUTE_MS) return [];
    const minutes = Math.round((until - now) / MINUTE_MS);
    const key = entry.ticket.key;
    return [{ kind: "long-wait", key, reason: `declared a wait until ${new Date(until).toISOString()}, ${minutes} min from now: ${entry.working?.reason}`, since: entry.working?.at ?? null,
      act: `pane(key: "${key}") shows the run; if the result is already clear or the wait can run in parallel or in CI, record that with add_decision(key: "${key}", …) and stop(key: "${key}"), else leave it to run` } as const];
  });
}

/** The `until` that the running `entry` declared in its `working` outcome, or null: it is not running, is not idle in the wait (the board clears `waiting` when the agent works again but keeps `until`), declared none, or waits on the person's session (a `session-ask` lists that run). PURE. */
function declaredUntil(entry: ViewEntry): number | null {
  if (entry.phase !== "running" || entry.working?.waiting !== true || isWaitingOnPerson(entry)) return null;
  return entry.working.until ?? null;
}
