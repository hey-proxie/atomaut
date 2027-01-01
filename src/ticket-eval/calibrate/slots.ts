/**
 * Room for a number of workers, handed out in the order it is asked for.
 */
import type { Task, Waiting } from "./calibrate.types.ts";

export class Slots {
  readonly #capacity: number;
  readonly #queue: Waiting[] = [];
  #free: number;

  constructor(capacity: number) {
    this.#capacity = capacity;
    this.#free = capacity;
  }

  /** Runs `task` once its `weight` is free. A weight above the capacity takes all of it. */
  async run<T>(weight: number, task: Task<T>): Promise<T> {
    const taken = Math.min(weight, this.#capacity);
    await new Promise<void>((start) => { this.#queue.push({ weight: taken, start }); this.#admit(); });
    return this.#holding(taken, task);
  }

  /** Runs `task`, and gives the `taken` room back when it ends. */
  async #holding<T>(taken: number, task: Task<T>): Promise<T> {
    try {
      return await task();
    } finally {
      this.#release(taken);
    }
  }

  #release(taken: number): void {
    this.#free += taken;
    this.#admit();
  }

  /** Starts every task at the head of the queue that fits what is free. */
  #admit(): void {
    while (this.#queue.length > 0 && this.#queue[0].weight <= this.#free) this.#startNext();
  }

  #startNext(): void {
    const { weight, start } = this.#queue.shift() as Waiting;
    this.#free -= weight;
    start();
  }
}
