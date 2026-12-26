import type { ChildProcess, SpawnOptions } from "node:child_process";
import type { EventEmitter } from "node:events";

/** What is used of a `ChildProcess`. */
export type Child = Pick<ChildProcess, "pid" | "stdin" | "stdout" | "stderr" | "kill"> & Pick<EventEmitter, "once">;

/** The programs and pids the voice plugin touches: started, asked whether they are alive, and signalled. */
export type Processes = Readonly<{
  spawn: (file: string, commandArguments: readonly string[], options: SpawnOptions) => Child;
  isAlive: (pid: number) => boolean;
  signal: (pid: number, signal: NodeJS.Signals) => void;
}>;

/** Waits for `ms` milliseconds. */
export type Sleep = (ms: number) => Promise<void>;

/** Stops a child's watch on its signal: forgets the signal, and kills the child if it still runs. */
export type Release = () => void;
