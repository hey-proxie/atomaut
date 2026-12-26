// @ts-check
/**
 * module: the sounds under way, which the listener starts without waiting and ends only once they have (HEY-70)
 */
import type { LogSink } from "../index.types.ts";
import type { SoundDone } from "./sounds.types.ts";
import { reasonOf } from "../reason.ts";

export class Sounds {
  readonly #log: LogSink;
  readonly #playing = new Set<Promise<unknown>>();

  constructor(log: LogSink) {
    this.#log = log;
  }

  start(sound: Promise<unknown>): void {
    const settled: Promise<void> = this.#settle(sound, () => { this.#playing.delete(settled); });
    this.#playing.add(settled);
  }

  async ended(): Promise<void> {
    await Promise.all(this.#playing);
  }

  /** Waits for `sound`, logging a failure to play it; `done` is told once it has ended, however it ended. */
  async #settle(sound: Promise<unknown>, done: SoundDone): Promise<void> {
    try {
      await sound;
    } catch (error) {
      this.#log(`voice: a reply did not play: ${reasonOf(error)}`);
    } finally {
      done();
    }
  }
}
