// @ts-check
/**
 * module: programs that exist only in memory, for the voice plugin's tests (HEY-70)
 */
import { Started } from "./fake-child.ts";
import type { Processes } from "./seams.ts";

export type FakeOptions = Readonly<{
  /** How long a player plays what it was given; `Infinity` until it is killed. */
  playMs?: (child: Started) => number;
  /** Programs that cannot start. */
  missing?: readonly string[];
  /** Told of every program as it is started, before it runs: what `open` does to the voice helper, a test does here (HEY-72). */
  onStart?: (child: Started) => void;
}>;

/** A player reads its input, plays for `playMs`, and exits 0. `open` exits 0 at once, as it does once LaunchServices has the app. */
export class FakeProcesses implements Processes {
  readonly started: Started[] = [];
  readonly signals: [number, string][] = [];
  readonly #alive = new Map<number, Started>();
  readonly #options: FakeOptions;

  spawn = (file: string, commandArguments: readonly string[]): Started => {
    const program = file.split("/").at(-1) ?? file;
    const child = new Started(program, commandArguments, (pid) => this.#alive.delete(pid));
    this.started.push(child);
    this.#options.onStart?.(child);
    if (this.#options.missing?.includes(program) === true) child.failToStart();
    else this.#run(child);
    return child;
  };

  isAlive = (pid: number): boolean => pid === process.pid || this.#alive.has(pid);

  signal = (pid: number, signal: NodeJS.Signals): void => {
    this.signals.push([pid, signal]);
    this.#alive.get(pid)?.end(null);
  };

  constructor(options: FakeOptions = {}) {
    this.#options = options;
  }

  #run(child: Started): void {
    this.#alive.set(child.pid, child);
    if (child.program === "afplay") this.#play(child);
    if (child.program === "ffplay") child.stdin.once("finish", () => this.#play(child));
    if (child.program === "open") setTimeout(() => child.end(0), 1);
  }

  #play(child: Started): void {
    const length = this.#options.playMs?.(child) ?? 5;
    if (length !== Infinity) setTimeout(() => child.end(0), length);
  }
}
