/** Whether this process was stopped for a while, as the board freezes a run under memory pressure while the clock goes on. */
import type { Clock, Stop } from "../index.types.ts";

const BEAT_MS = 500;
/** A beat this late is no busy loop: the process did not run. */
const LATE_MS = 2500;

export class PauseWatch {
  readonly #now: Clock;
  readonly #timer: NodeJS.Timeout;
  #last: number;
  #hasPaused = false;

  constructor(now: Clock = Date.now) {
    this.#now = now;
    this.#last = now();
    this.#timer = setInterval(() => this.#beat(), BEAT_MS);
  }

  isPaused(): boolean {
    this.#beat();
    return this.#hasPaused;
  }

  end(): void {
    clearInterval(this.#timer);
  }

  #beat(): void {
    const at = this.#now();
    this.#hasPaused ||= at - this.#last > LATE_MS;
    this.#last = at;
  }
}

/** What stopped a run, `stopped`, judged by the `pause` watch over it: a time limit reached while this process was stopped says nothing, since the clock went on and the tests did not. */
export const unfrozen = (stopped: Stop | null, pause: Pick<PauseWatch, "isPaused">): Stop | null =>
  (stopped === "time" && pause.isPaused() ? "paused" : stopped);
