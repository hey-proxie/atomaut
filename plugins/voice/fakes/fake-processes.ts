// @ts-check
/**
 * module: programs that exist only in memory, for the voice plugin's tests (HEY-70)
 */
import type { Processes } from "../seams.types.ts";
import { StartedChild } from "./fake-child.ts";
import type { FakeOptions } from "./fake-processes.types.ts";

/** A player reads its input, plays for `playMs`, and exits 0. `open` exits 0 at once, as it does once LaunchServices has the app. */
export class FakeProcesses implements Processes {
  readonly started: StartedChild[] = [];
  readonly signals: [number, string][] = [];
  readonly #alive = new Map<number, StartedChild>();
  readonly #options: FakeOptions;

  spawn = (file: string, commandArguments: readonly string[]): StartedChild => {
    const program = file.split("/").at(-1) ?? file;
    const child = new StartedChild(program, commandArguments, (pid) => this.#alive.delete(pid));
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

  #run(child: StartedChild): void {
    this.#alive.set(child.pid, child);
    switch (child.program) {
      case "afplay": { this.#play(child); break; }
      case "ffplay": { child.stdin.once("finish", () => this.#play(child)); break; }
      case "open": { setTimeout(() => child.end(0), 1); break; }
    }
  }

  #play(child: StartedChild): void {
    const length = this.#options.playMs?.(child) ?? 5;
    if (length !== Infinity) setTimeout(() => child.end(0), length);
  }
}
