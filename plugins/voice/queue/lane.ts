// @ts-check
/**
 * module: work the listener starts and does not wait for, so that the microphone is never blocked (HEY-70)
 */
import type { LogSink } from "../index.types.ts";
import type { LaneWork } from "./lane.types.ts";
import { reasonOf } from "../reason.ts";

/** Work done one at a time in the order it was given. A failure is logged and the next still runs. */
export class Lane {
  readonly #log: LogSink;
  #last: Promise<unknown> = Promise.resolve();
  #pending = 0;

  constructor(log: LogSink) {
    this.#log = log;
  }

  get pending(): number {
    return this.#pending;
  }

  add(what: string, work: LaneWork): void {
    this.#pending += 1;
    this.#last = this.#after(this.#last, what, work);
  }

  drained(): Promise<unknown> {
    return this.#last;
  }

  /** Runs `work` once `previous` has settled, logging its failure as `what`, and counts it as done when it has ended. */
  async #after(previous: Promise<unknown>, what: string, work: LaneWork): Promise<void> {
    try {
      await previous;
      await work();
    } catch (error) {
      this.#log(`voice: ${what} failed: ${reasonOf(error)}`);
    } finally {
      this.#pending -= 1;
    }
  }
}
