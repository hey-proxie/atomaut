// @ts-check
/**
 * A review claim that waits, as the sweeps of open pull requests see it (HEY-337). A claim just written is read back for a few seconds, and a sweep does not stand for them: it goes on with its other pull
 * requests, and waits for the look it left before it ends. This also says when a head whose claim could not be made is tried again.
 *
 * @module
 */

import { log, messageOf } from "../pool/pool-state.ts";
import type { Ended, Heard, Look, Say, Sweep, TakeLook } from "./claim-retry.types.ts";

/** How often the sweep of open pull requests looks again. A test holds it equal to the server's `FEEDBACK_MS`. */
export const REVIEW_SWEEP_MS = 180_000;

const MINUTE_MS = 60_000;

/** What the log adds to a refused claim of a head the next sweep starts again. */
export const NEXT_TRY_WORDS = `; the next review sweep tries again, within ${REVIEW_SWEEP_MS / MINUTE_MS} minutes`;

/** The pull requests sweeps listen for, by pool. */
const HEARD = new WeakMap<object, Map<string, Heard>>();

/** What the start of a reviewer for `url` calls when its claim begins to wait, or undefined when no sweep of `pool` is looking at it. */
export const claimWaitsHeardBy = (pool: object, url: string): Say | undefined => HEARD.get(pool)?.get(url)?.say;

/**
 * Runs a sweep of `pool`, whose looks are each made through `take`, and settles only once every look it left behind has ended.
 * @param pool the pool sweeping
 * @param sweep the sweep itself
 * @throws the sweep's failure, else the first of a look left behind, once all have ended; any further one is logged
 */
export async function goingOnWhileClaimsWait(pool: object, sweep: Sweep): Promise<void> {
  const left: Promise<Ended>[] = [];
  const swept = await endOf(() => sweep(takeLookOf(pool, left)));
  const [first, ...others] = [swept, ...(await Promise.all(left))].filter((ended) => ended.failed);
  for (const { error } of others) log(`a sweep of open pull requests also failed: ${messageOf(error)}`);
  if (first !== undefined) throw first.error;
}

/** The `take` of one sweep of `pool`, which puts the looks it leaves behind in `left`. */
const takeLookOf = (pool: object, left: Promise<Ended>[]): TakeLook => async (url, look) => {
  const { waiting } = listen(pool, url);
  const ended = endAndUnlisten(pool, url, look);
  const first = await Promise.race([ended, waiting]);
  if (first === undefined) left.push(ended);
  else throwFailure(first);
};

function listen(pool: object, url: string): Heard {
  const urls = HEARD.get(pool) ?? new Map<string, Heard>();
  HEARD.set(pool, urls);
  const heard = urls.get(url) ?? newHeard();
  urls.set(url, heard);
  heard.sweeps += 1;
  return heard;
}

function newHeard(): Heard {
  const { promise: waiting, resolve }: PromiseWithResolvers<void> = Promise.withResolvers();
  return { waiting, say: () => resolve(), sweeps: 0 };
}

/** `look` ended as `endOf` says, and the listening at `url` of `pool` is over once it has. */
async function endAndUnlisten(pool: object, url: string, look: Look): Promise<Ended> {
  try {
    return await endOf(look);
  } finally {
    unlisten(pool, url);
  }
}

function unlisten(pool: object, url: string): void {
  const urls = HEARD.get(pool);
  const heard = urls?.get(url);
  if (heard === undefined) return;
  heard.sweeps -= 1;
  if (heard.sweeps === 0) urls?.delete(url);
}

async function endOf(look: Look): Promise<Ended> {
  try {
    await look();
    return { failed: false };
  } catch (error) {
    return { failed: true, error };
  }
}

function throwFailure(ended: Ended): void {
  if (ended.failed) throw ended.error;
}
