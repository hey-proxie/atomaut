/**
 * Waiting for something to happen, for no longer than a start may take.
 */

import type { Condition } from "./wait.types.ts";

export const START_WAIT_MS = 60_000;

export const sleep = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });

export async function waitFor(what: string, isMet: Condition): Promise<void> {
  const until = Date.now() + START_WAIT_MS;
  while (Date.now() < until) {
    if (await isMet()) return;
    await sleep(100);
  }
  throw new Error(`${what} did not happen within ${START_WAIT_MS / 1000} s`);
}
