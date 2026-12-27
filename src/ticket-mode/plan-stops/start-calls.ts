/** The tool calls that start a finished run again, read from the refusals the board answers them with, so that an `act` and a refusal cannot drift apart (HEY-499). PURE. */
import { isParked } from "../board-view/pull-status-and-notes.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import type { ViewEntry } from "../board-view/view-types-and-filters.ts";
import { queueToContinue } from "../queue/queue-next-step.ts";
import { respondRefusal } from "../queue/queue-respond-refusal.ts";
import { retryRefusal } from "../queue/queue-retry-refusal.ts";
import { isStoppedWithNoWorktree } from "./stopped-at-plan.ts";

/**
 * Why Respond would refuse `entry`, or null when it would take it. The pool closes a parked workspace itself, so the run is asked about without one. PURE.
 * @param entry the ticket's run
 */
export const respondRefusalFor = (entry: ViewEntry): string | null => respondRefusal(entry.ticket.key, { ...entry, workspace: undefined }, []);

/**
 * Each call that starts `entry`, a finished run, again and that the board takes in the run's present state, the one to prefer first; none when no call does. PURE.
 * @param entry the ticket's run
 */
export function startCallsOf(entry: ViewEntry): string[] {
  const { key } = entry.ticket;
  if (queueToContinue(entry) !== null) return [`queue(keys: ["${key}"])`];
  const respond = openPulls(entry).length > 0 && respondRefusalFor(entry) === null ? [`respond(key: "${key}")`] : [];
  const retry = retryCallOf(entry);
  return retry === null ? respond : [...respond, retry];
}

/** The call, or the two in order, that retries `entry`; null when Retry would refuse it even with no workspace. PURE. */
function retryCallOf(entry: ViewEntry): string | null {
  if (retryRefusal({ ...entry, workspace: undefined }) !== null) return null;
  const { key } = entry.ticket;
  const retry = `retry(key: "${key}")`;
  return isRetriedAsItIs(entry) ? retry : `close(key: "${key}", confirm: true) then ${retry}`;
}

/** Whether Retry takes `entry` without a Close first: it holds no workspace, or it is one Retry closes itself. PURE. */
const isRetriedAsItIs = (entry: ViewEntry): boolean => !isParked(entry) || entry.outcome?.kind === "wrong-repo" || isStoppedWithNoWorktree(entry);
