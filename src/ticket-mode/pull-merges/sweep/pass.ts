// @ts-check
/**
 * What one pass of the merge record works from: the board's finished runs, what the passes before it remembered, and the reads it may still make of the code host.
 */

import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { Memory } from "../sweep.types.ts";

/** The most pull requests the code host is asked about in one pass. */
export const MAX_READS = 10;

/** The reads one pass may still make. */
export class Budget {
  private left = MAX_READS;

  /** Whether one more read may be made, which it counts. */
  take(): boolean {
    if (this.left <= 0) return false;
    this.left -= 1;
    return true;
  }
}

/**
 * The finished runs of `ctx`'s queue now.
 * @param context the pool
 */
export const finishedRuns = (context: PoolContext): Entry[] => context.store.get().entries.filter((entry) => entry.phase === "finished");

const memories = new WeakMap<PoolContext, Memory>();

/**
 * What the pass of `ctx` remembers: made when it is first asked for.
 * @param context the pool
 */
export function memoryOf(context: PoolContext): Memory {
  const kept = memories.get(context);
  if (kept !== undefined) return kept;
  const made: Memory = { askedAt: new Map(), closedTimes: new Map(), written: new Map(), turns: { last: Promise.resolve() } };
  memories.set(context, made);
  return made;
}
