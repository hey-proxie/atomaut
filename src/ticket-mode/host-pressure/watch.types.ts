import type { HoldResource } from "./hold.types.ts";
import type { DiskBytes } from "./host-disk.types.ts";
import type { RunProcess } from "./run-processes.types.ts";

/** What the board logs to a run when it stops its command: the command (cut), the pid, what was held, for how long, and the figure the command had reached. */
export type CommandStopped = Readonly<{ kind: "command-stopped"; command: string; pid: number; resource: HoldResource; heldMs: number; figure: string }>;

/** What the watch reads and does. `startOf` is a process's start time now, or null when it is gone; `hostDisk` is what the host's physical disks have moved since boot, or null. */
export type WatchSeams = Readonly<{
  stateDir: string;
  processes: (scopes: readonly string[]) => Promise<readonly RunProcess[]>;
  startOf: (pid: number) => Promise<number | null>;
  hostDisk: () => Promise<DiskBytes | null>;
  held: () => number;
  frozen: () => readonly string[];
  signal: (pid: number, signal: "SIGTERM" | "SIGKILL") => void;
  stopped: (unit: string, body: CommandStopped) => void;
  tell: (unit: string, text: string) => void;
  log: (line: string) => void;
}>;

/** The windows and marks, which a test shortens. They are not a host setting. */
export type WatchOptions = Readonly<{ noticeAfterMs: number; nameAfterMs: number; stopAfterMs: number; killAfterMs: number; ioFullAtLeast: number; cpuSomeAtLeast: number; quietLooks: number }>;

/** Undoes the load a test put on the host. */
export type Undo = () => void;

/** A command stop the board told a run about: its unit and the body. */
export type StopTold = { unit: string; body: CommandStopped };

/** Adds to the load a test puts on the host between two looks. */
export type Grow = () => void;

/** The process the board stopped, with when it was started and when it is to be ended. */
export type KillTarget = { pid: number; started: number; at: number };

/** One part of a look: it reads and acts, and may fail. */
export type Part = () => Promise<void>;
