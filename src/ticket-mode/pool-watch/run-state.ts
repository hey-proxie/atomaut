/** What the queue holds of a run now, the pane status that says a run stopped, and the record of a running run's watch in one pass. */
// @ts-check

import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";

/**
 * Whether the run of `key` is still running in the queue as it is now: its pane was read, or its worker prompted, without holding the loop (A11-282).
 * @param ctx the pool
 * @param key the ticket key of the run
 */
export const stillRunning = (ctx: PoolContext, key: string): boolean => ctx.store.get().entries.find((e) => e.ticket.key === key)?.phase === "running";

/**
 * The run `entry` is, as the queue holds it now, or undefined when it is no longer a finished run.
 * @param ctx the pool
 * @param entry the run as it was read
 */
export const finishedNow = (ctx: PoolContext, entry: Entry): Entry | undefined => {
  const current = ctx.store.get().entries.find((each) => each.ticket.key === entry.ticket.key);
  return current?.phase === "finished" ? current : undefined;
};

/** One running run as the queue holds it, with this pass's reads. */
export type RunWatch = { entry: Entry; name: string; dir: string; folder: string; resumed: ReadonlySet<string>; status: ReadonlyMap<string, string>; quick: boolean };

/** The listing's status by label, and whether a quick look took it (HEY-281). */
export type Listed = { status: ReadonlyMap<string, string>; quick: boolean };

/**
 * Whether the run's agent has stopped working: its pane reads idle, or it reads done. PURE.
 * @param seen the pane's status as it was read
 * @returns whether the agent has stopped working
 */
export function stoppedWorking(seen: string): boolean {
  return seen === "idle" || seen === "done";
}
