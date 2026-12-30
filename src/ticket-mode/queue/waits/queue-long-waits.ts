// @ts-check
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import { waitTarget } from "../../board-view/waits/long-waits.ts";
import type { Queue } from "../queue-entries-and-outcomes.ts";

/**
 * The queue with each queued run's `waitSince` as of `now`: a run that waits on a ticket keeps the time it began to wait on that one, a run that now waits on another ticket begins again, and a run that waits on
 * nothing, or is not queued, has none. The same queue, not a copy, when nothing changed, so a pass that finds the same waits writes nothing. PURE.
 * @param queue the queue to change
 * @param now the current time, in milliseconds
 */
export function recordWaits(queue: Queue, now: number): Queue {
  let isChanged = false;
  const entries = queue.entries.map((entry) => {
    const on = waitTarget(entry, queue.entries)?.key;
    if (on === entry.waitSince?.on) return entry;
    isChanged = true;
    const rest = withoutKeys(entry, "waitSince");
    return on === undefined ? rest : { ...rest, waitSince: { on, since: now } };
  });
  return isChanged ? { ...queue, entries } : queue;
}
