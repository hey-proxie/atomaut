import { find, replace, type Entry, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { requeueStopped } from "../queue/queue-pins.ts";
import { HOLD_PASSES } from "./store.ts";
import type { CiHold } from "./store.types.ts";
import type { StopOrder } from "./hold.types.ts";

const hold = (reason: string, at: number): CiHold => ({ reason, at, passes: 0 });

/**
 * A live run is stopped for its CI spend and queued again, with `ciHold` saying why and `session` the Claude session its agent had: see {@link requeueStopped}. Only a live entry is changed. PURE.
 * Nothing pauses a live run in place, so the hold is a stop: the run is queued again with its Claude session, and the hold counts the passes from there. A run that started before the board recorded its first start is counted from its latest start, which the stop would drop, so that start is kept.
 * @param queue the queue the run is on
 * @param key the ticket key of the run to stop
 * @param stop why the run is held, when, and in which session
 * @param stop.reason why the run is held
 * @param stop.now the time of the stop
 * @param stop.session the Claude session the run's agent had, if any
 */
export function requeueForCiHold(queue: Queue, key: string, stop: StopOrder): Queue {
  const { reason, now, session } = stop;
  const entry = find(queue, key);
  const since = entry?.ciSince === undefined && entry?.startedAt !== undefined ? { ciSince: entry.startedAt } : {};
  return requeueStopped(queue, key, { now: now, why: "ci-budget", record: { ciHold: hold(reason, now), ...since }, ...(session === undefined ? {} : { session }) });
}

/**
 * A finished run is not stopped and nothing holds it: its next round, whoever starts it, is told the reason in its brief. Only a finished entry is changed. PURE.
 * @param queue the queue the run is on
 * @param key the ticket key of the finished run
 * @param reason the reason the next round is told
 */
export const tellFinishedRun = (queue: Queue, key: string, reason: string): Queue =>
  replace(queue, key, (entry) => (entry.phase === "finished" ? { ...entry, ciTold: reason } : entry));

/**
 * Whether a queued entry is held back for its CI spend: it has a hold that has not seen {@link HOLD_PASSES} passes of the board. PURE.
 * @param entry the queue entry to check
 */
export const isCiHeld = (entry: Entry): boolean => entry.ciHold !== undefined && entry.ciHold.released !== true;

/**
 * One pass of the board has gone by: each queued entry with a hold has seen one more, and a hold that has seen {@link HOLD_PASSES} is released. No person releases a hold. PURE.
 * @param queue the queue whose holds age
 */
export function ageHolds(queue: Queue): Queue {
  if (queue.entries.every((entry) => !(entry.phase === "queued" && isCiHeld(entry)))) return queue;
  return { ...queue, entries: queue.entries.map((entry) => {
    if (entry.phase !== "queued" || entry.ciHold === undefined || !isCiHeld(entry)) return entry;
    const passes = entry.ciHold.passes + 1;
    return { ...entry, ciHold: { ...entry.ciHold, passes, ...(passes >= HOLD_PASSES ? { released: true as const } : {}) } };
  }) };
}
