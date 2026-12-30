import type { DiskBytes } from "../host-readings/host-disk.types.ts";
import type { RunProcess } from "../host-readings/run-processes.types.ts";
import type { HoldResource, ProcessIdentity } from "./hold.types.ts";

/** What the board logs to a run when it stops its command: the command (cut), the pid, what was held, for how long, and the figure the command had reached. */
export type CommandStopped = Readonly<{ kind: "command-stopped"; command: string; pid: number; resource: HoldResource; heldMs: number; figure: string }>;

/** What the watch reads and does. `startOf` is a process's start time now, or null when it is gone; `endedChildren` are a process's children that have ended and are not reaped; `hostDisk` is what the host's physical disks have moved since boot, or null. */
export type WatchSeams = Readonly<{
  stateDir: string;
  processes: (scopes: readonly string[]) => Promise<readonly RunProcess[]>;
  startOf: (pid: number) => Promise<number | null>;
  endedChildren: (pid: number) => Promise<readonly ProcessIdentity[]>;
  hostDisk: () => Promise<DiskBytes | null>;
  held: () => number;
  frozen: () => readonly string[];
  signal: (pid: number, signal: "SIGTERM" | "SIGKILL") => void;
  stopped: (unit: string, body: CommandStopped) => void;
  tell: (unit: string, text: string) => void;
  /** The read notice told the run of `unit` that it stalls the disk, which `retro` counts (HEY-440). */
  noticed?: (unit: string) => void;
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

/** The children a test's loop starts one after another, each by its number from 0: its start, its work at one look and its end. */
export type Successive = Readonly<{ start: (nth: number) => void; work: (nth: number) => void; end: (nth: number) => void }>;

/** What a test's made-up host holds: the starts that wait, the frozen runs, the pids another process has since, the processes that ended and are not reaped, and what its disks have read. */
export type MadeUpState = { held: number; frozen: string[]; reused: Set<number>; zombies: Map<number, RunProcess>; disk: number | null };

/** What a watch did to a test's made-up host: the signals sent, the stops logged, and the lines told and logged. */
export type MadeUpDone = { sent: string[]; stops: StopTold[]; told: string[]; logged: string[] };

/** The processes the board stopped, each with when it was started, and when they are to be ended. */
export type KillTarget = { processes: readonly ProcessIdentity[]; at: number };

/** One part of a look: it reads and acts, and may fail. */
export type Part = () => Promise<void>;

/** The looks a test takes while a run is frozen. */
export type Act = () => Promise<void>;
