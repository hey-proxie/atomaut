/**
 * How long the event loop was held while one call was out (HEY-272, the owner's decision of 2026-12-22): a held loop reads an answer late, so a call's own time limit can fire on an answer that has arrived.
 *
 * A timer that should fire every few milliseconds is late by as long as the loop was held. Node's `monitorEventLoopDelay` is one histogram for the process, which calls side by side would reset under each other, so each
 * call has a timer of its own.
 */

import type { LoopHeldReader } from "./loop-delay.types.ts";

/** How often the loop is looked at, in ms: a hold shorter than this can pass unseen. */
const SAMPLE_MS = 20;

/** The lateness of one call's timer, added up as it fires. */
class Watch {
  #last = performance.now();
  #longest = 0;
  #total = 0;

  sample(): void {
    const now = performance.now();
    const late = Math.max(0, now - this.#last - SAMPLE_MS);
    this.#longest = Math.max(this.#longest, late);
    this.#total += late;
    this.#last = now;
  }

  said(): string {
    return `loop held ${Math.round(this.#longest)} ms at longest, ${Math.round(this.#total)} ms in all`;
  }
}

/** Starts watching the loop, and answers the function that stops and says how long it was held: at longest at once, and in all. The timer never keeps the process alive. */
export function loopDelay(): LoopHeldReader {
  const watch = new Watch();
  const timer = setInterval(() => watch.sample(), SAMPLE_MS);
  timer.unref();
  return () => {
    watch.sample();
    clearInterval(timer);
    return watch.said();
  };
}
