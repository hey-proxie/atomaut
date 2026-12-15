// @ts-check
/**
 * module: work the listener starts and does not wait for, so that the microphone is never blocked (HEY-70)
 */
import { reasonOf } from "./reason.ts";

/** Work done one at a time in the order it was given. A failure is logged and the next still runs. */
export class Lane {
  readonly #log: (line: string) => void;
  #last: Promise<unknown> = Promise.resolve();
  #pending = 0;

  constructor(log: (line: string) => void) {
    this.#log = log;
  }

  get pending(): number {
    return this.#pending;
  }

  add(what: string, work: () => unknown): void {
    this.#pending += 1;
    this.#last = this.#last.then(work)
      .catch((error: unknown) => this.#log(`voice: ${what} failed: ${reasonOf(error)}`))
      .finally(() => { this.#pending -= 1; });
  }

  drained(): Promise<unknown> {
    return this.#last;
  }
}
