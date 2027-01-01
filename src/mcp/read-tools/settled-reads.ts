/** A read that may fail or be late without losing the rest of an answer. */
import { failureText } from "../board/board-client.ts";
import type { Settled } from "./settled-reads.types.ts";

/**
 * A read that failed is null, with why, so one route down does not lose the rest of an answer.
 * @param read the read to wait for
 */
export async function settled<T>(read: Promise<T>): Promise<Settled<T>> {
  try {
    return { value: await read, failure: null };
  } catch (error) {
    return { value: null, failure: failureText(error) };
  }
}

/** How often a waiting read looks at whether its own process is running, in ms. */
const TICK_MS = 100;
/** A tick late by less than this, in ms, is the timer's own imprecision and no hold. */
const LATE_TICK_MS = 50;

/**
 * `read`, or a failure that says no answer came within `ms`, and for how much of that time this process was held itself: what kept the answer is not known here.
 * @param read the read to wait for
 * @param ms the longest wait (ms)
 */
export async function within<T>(read: Promise<T>, ms: number): Promise<T> {
  const own = watchOwnHolds();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_done, fail) => { timer = setTimeout(() => fail(new Error(`no answer within ${ms / 1000} s (this process was itself held for ${(own.heldMs() / 1000).toFixed(1)} s of that time)`)), ms); });
  try {
    return await Promise.race([read, late]);
  } finally {
    clearTimeout(timer);
    own.stop();
  }
}

/** Adds up how late this process's ticks come, from now until stopped. */
function watchOwnHolds() {
  let last = performance.now();
  let held = 0;
  const lateness = (): number => Math.max(0, performance.now() - last - TICK_MS);
  const ticks = setInterval(() => {
    const late = lateness();
    if (late > LATE_TICK_MS) held += late;
    last = performance.now();
  }, TICK_MS);
  return { heldMs: () => held + lateness(), stop: () => clearInterval(ticks) };
}
