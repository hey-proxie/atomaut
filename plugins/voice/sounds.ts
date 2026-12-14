// @ts-check
/**
 * module: the sounds under way, which the listener starts without waiting and ends only once they have (HEY-70)
 */
import { reasonOf } from "./reason.ts";

export class Sounds {
  readonly #log: (line: string) => void;
  readonly #playing = new Set<Promise<unknown>>();

  constructor(log: (line: string) => void) {
    this.#log = log;
  }

  start(sound: Promise<unknown>): void {
    const settled: Promise<unknown> = sound.catch((error: unknown) => this.#log(`voice: a reply did not play: ${reasonOf(error)}`))
      .finally(() => this.#playing.delete(settled));
    this.#playing.add(settled);
  }

  async ended(): Promise<void> {
    await Promise.all(this.#playing);
  }
}
