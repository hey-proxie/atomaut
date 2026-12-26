/** What the queue holds of a run now, the pane status that says a run stopped, and the record of a running run's watch in one pass. */
// @ts-check

import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";

/**
 * Whether the run of `key` is still running in the queue as it is now: its pane was read, or its worker prompted, without holding the loop (A11-282).
 * @param context the pool
 * @param key the ticket key of the run
 */
export const isStillRunning = (context: PoolContext, key: string): boolean => context.store.get().entries.find((each) => each.ticket.key === key)?.phase === "running";

/**
 * The run `entry` is, as the queue holds it now, or undefined when it is no longer a finished run.
 * @param context the pool
 * @param entry the run as it was read
 */
export const finishedNow = (context: PoolContext, entry: Entry): Entry | undefined => {
  const current = context.store.get().entries.find((each) => each.ticket.key === entry.ticket.key);
  return current?.phase === "finished" ? current : undefined;
};



/**
 * Whether the run's agent has stopped working: its pane reads idle, or it reads done. PURE.
 * @param seen the pane's status as it was read
 * @returns whether the agent has stopped working
 */
export function isStoppedWorking(seen: string): boolean {
  return seen === "idle" || seen === "done";
}
