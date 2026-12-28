import { beforeRemoval } from "../../lib/temporary-fixture.ts";
import { allFlowReadsSettled } from "../board-figures/flow-reads.ts";
import { reviewsRecorded } from "../pool-reviewers/pool-reviewers.ts";
import { mergedEndRefreshesSettled } from "../pool-tracker/merged-end-refresh.ts";
import { createPool } from "../pool/pool.ts";
import type { QueueStore } from "../pool/pool.ts";
import type { PoolDependencies } from "../pool/pool-seams.types.ts";

/** What the pool reads a restart from when a test names none: the one boot and the one herdr start of `poolFixture`. */
const STEADY_RESTART_READS: NonNullable<PoolDependencies["restartReads"]> = { bootId: () => "boot-1", herdrStart: () => "1" };

beforeRemoval(reviewsRecorded);
beforeRemoval(allFlowReadsSettled);
beforeRemoval(mergedEndRefreshesSettled);

/** Every pool this module made, so a test that waits for background work waits for the reads of all of them. */
const made: ReturnType<typeof createPool>[] = [];

/**
 * A pool as `createPool` makes it, whose `tick` settles only after the reads it began have ended and the pass they woke has run.
 * In production a read that ends wakes the pool, so a test of what a pass starts waits for those reads before it asserts; a test of the pass that does not wait uses `createPool` itself.
 * The pass reads herdr's start from the service manager, a real `systemctl` a test must not run and would wait for, so the restart reads default to steady values unless the test gives its own.
 * @param store the queue store the pool keeps its entries in
 * @param dependencies the pool's dependencies, as `createPool` takes them
 */
export function createSettledPool(store: QueueStore, dependencies: PoolDependencies) {
  const pool = createPool(store, { restartReads: STEADY_RESTART_READS, ...dependencies });
  made.push(pool);
  return { ...pool, tick: async (): Promise<void> => { await pool.tick(); await pool.startReadsSettled(); } };
}

/** Settles once the reads every pool made here began have ended, and the passes they woke have run. */
export async function readsSettled(): Promise<void> {
  for (const pool of made) await pool.startReadsSettled();
}

const WOKEN_PASS_TURNS = 50;

/** `watchFeedback` does not wait for the pass a queued round wakes, so this lets that pass finish before a test removes its state folder. */
export async function wokenPassFinished(): Promise<void> {
  for (let turn = 0; turn < WOKEN_PASS_TURNS; turn += 1) await new Promise((resolve) => setImmediate(resolve));
}
