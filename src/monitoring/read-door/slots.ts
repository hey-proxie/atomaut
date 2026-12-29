/** How many reads run at once: a further one waits its turn, and is told the door is busy when none comes in time. */
import type { Release, Slots, Take } from "./slots.types.ts";

class SlotQueue {
  #held = 0;
  readonly #waiting: Take[] = [];
  readonly #most: number;
  readonly #waitMs: number;
  readonly #giveBack = (): void => this.#release();

  constructor(most: number, waitMs: number) {
    this.#most = most;
    this.#waitMs = waitMs;
  }

  take(): Promise<Release | null> {
    if (this.#held >= this.#most) return this.#queued();
    this.#held += 1;
    return Promise.resolve(this.#giveBack);
  }

  #release(): void {
    const next = this.#waiting.shift();
    if (next === undefined) this.#held -= 1;
    else next();
  }

  #queued(): Promise<Release | null> {
    const { promise, resolve } = Promise.withResolvers<Release | null>();
    const take = (): void => {
      clearTimeout(timer);
      resolve(this.#giveBack);
    };
    const timer = setTimeout(() => resolve(this.#leave(take)), this.#waitMs);
    this.#waiting.push(take);
    return promise;
  }

  /** The one that waited too long to `take` a slot gives up its place, and is told null. */
  #leave(take: Take): null {
    this.#waiting.splice(this.#waiting.indexOf(take), 1);
    return null;
  }
}

/** At most `most` holders at a time, each further one waiting up to `waitMs`. */
export function slotsOf(most: number, waitMs: number): Slots {
  const queue = new SlotQueue(most, waitMs);
  return () => queue.take();
}
