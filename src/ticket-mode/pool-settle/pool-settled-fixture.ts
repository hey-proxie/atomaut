import { beforeRemoval } from "../../lib/temporary-fixture.ts";
import { allFlowReadsSettled } from "../board-figures/flow-reads.ts";
import type { QueueStore } from "../pool/pool.ts";
import { createPool } from "../pool/pool.ts";
import type { PoolDependencies } from "../pool/pool-seams.types.ts";
import { reviewsRecorded } from "../pool-reviewers/review-token-record.ts";
import type { Named, Reached, Release, WhileHeld } from "./pool-settled-fixture.types.ts";

/** What the pool reads a restart from when a test names none: the one boot and the one herdr start of `poolFixture`. */
const STEADY_RESTART_READS: NonNullable<PoolDependencies["restartReads"]> = { bootId: () => "boot-1", herdrStart: () => "1" };

/** Every pool this module made, so a test that waits for background work waits for the reads of all of them. */
const made: ReturnType<typeof createPool>[] = [];

/** How long a test's folder waits for the work under way before the test fails: without a limit, work nobody releases hangs until the suite's own, and names nothing. */
const WORK_LIMIT_MS = 10_000;

/**
 * Settles once no pool made here has work under way, no review is being recorded and no flow figure is being read. Each can begin another, so it goes round until a whole round leaves nothing (HEY-537).
 * One hook and not one for each: `beforeRemoval` runs its hooks side by side, so a pass could begin a flow read after the flow reads had settled.
 * After `limitMs` it rejects, naming the work, and forgets the pools it gave up on, so that later tests do not meet the same work again.
 * @param limitMs the longest it waits, in ms
 */
export async function poolWorkSettled(limitMs = WORK_LIMIT_MS): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const givenUp = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(forgetBusyPools(limitMs)), limitMs); });
  try {
    await Promise.race([everythingSettled(), givenUp]);
  } finally {
    clearTimeout(timer);
  }
}

async function everythingSettled(): Promise<void> {
  do await oneRound();
  while (made.some((pool) => pool.workNames().length > 0));
}

async function oneRound(): Promise<void> {
  for (const pool of made) await pool.workSettled();
  await reviewsRecorded();
  await allFlowReadsSettled();
}

/** The failure of a wait past `limitMs`, which names the work still under way. It also forgets every pool made here, so no later wait meets that work. */
function forgetBusyPools(limitMs: number): Error {
  const names = made.flatMap((pool) => pool.workNames());
  made.length = 0;
  return new Error(`a pool's work was still under way after ${limitMs} ms: ${names.join("; ") || "a review's record or a flow figure's read"}`);
}

beforeRemoval(() => poolWorkSettled());

/**
 * Waits until nothing is under way in `pool` but the work a test holds, named by how each name ends, one piece for each: a second piece named alike is a woken pass still running.
 * @param pool the pool whose work is held
 * @param held the ends of the names of the held work
 */
export async function untilOnly(pool: Named, ...held: string[]): Promise<void> {
  const isOnlyHeld = (names: readonly string[]): boolean => names.length <= held.length && names.every((name) => held.some((end) => name.endsWith(end)));
  await until(() => isOnlyHeld(pool.workNames()), `nothing under way but ${held.join(" and ")}`);
}

/**
 * Runs `check`, and then `release` whether it passed or threw: work a test holds open must be let end, or the wait for it before the test's folder is removed fails at its limit.
 * @param release lets the held work end
 * @param check what the test does while it is held
 */
export async function releasingAfter<T>(release: Release, check: WhileHeld<T>): Promise<T> {
  try {
    return await check();
  } finally {
    release();
  }
}

/**
 * A pool as `createPool` makes it, whose `tick` settles only after the reads it began have ended and the pass they woke has run.
 * In production a read that ends wakes the pool, so a test of what a pass starts waits for those reads before it asserts; a test of the pass that does not wait uses {@link createKnownPool}.
 * The pass reads herdr's start from the service manager, a real `systemctl` a test must not run and would wait for, so the restart reads default to steady values unless the test gives its own.
 * @param store the queue store the pool keeps its entries in
 * @param dependencies the pool's dependencies, as `createPool` takes them
 */
export function createSettledPool(store: QueueStore, dependencies: PoolDependencies) {
  const pool = createKnownPool(store, { restartReads: STEADY_RESTART_READS, ...dependencies });
  return { ...pool, tick: async (): Promise<void> => { await pool.tick(); await pool.startReadsSettled(); } };
}

/**
 * A pool as `createPool` makes it, whose work {@link poolWorkSettled} waits for: for a test of the pass that does not wait for its reads.
 * @param store the queue store the pool keeps its entries in
 * @param dependencies the pool's dependencies, as `createPool` takes them
 */
export function createKnownPool(store: QueueStore, dependencies: PoolDependencies) {
  const pool = createPool(store, dependencies);
  made.push(pool);
  return pool;
}

/** Settles once the reads every pool made here began have ended, and the passes they woke have run. */
export async function readsSettled(): Promise<void> {
  for (const pool of made) await pool.startReadsSettled();
}

/**
 * Yields to the loop until `reached` answers true, for a test that must see work it holds part-way, where {@link poolWorkSettled} would wait for that work itself.
 * After `limitMs` it rejects, naming `what`.
 * @param reached whether the state the test waits for is there
 * @param what the state, as the failure names it
 * @param limitMs the longest it waits, in ms
 */
export async function until(reached: Reached, what: string, limitMs = WORK_LIMIT_MS): Promise<void> {
  const deadline = performance.now() + limitMs;
  while (!reached()) {
    if (performance.now() > deadline) throw new Error(`${what} was not reached after ${limitMs} ms`);
    await new Promise((resolve) => setImmediate(resolve));
  }
}
