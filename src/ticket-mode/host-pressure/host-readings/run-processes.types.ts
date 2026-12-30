import type { ProcessIdentity } from "../pressure-watch/hold.types.ts";
import type { DiskBytes } from "./host-disk.types.ts";
/** One process of a run: who it is (pid and start time, which tell it from a process that reused the pid), its parent, its command line, what it has moved on the disk and used of the CPU, and the scope it is in. */
export type RunProcess = Readonly<{
  pid: number;
  ppid: number;
  /** The process's start time in clock ticks since boot: with the pid, what names it. */
  started: number;
  command: string;
  /** The command line as the kernel keeps it, each argument whole (HEY-246). */
  argv: readonly string[];
  diskBytes: number;
  /** What of {@link RunProcess.diskBytes} was read (HEY-326). Both counts hold those of the children the process has reaped. */
  readBytes: number;
  cpuTicks: number;
  /** The CPU ticks of the children the process has reaped (HEY-367): a command that runs many short children does its work there. */
  reapedTicks: number;
  scope: string;
  /** The run the scope belongs to (its unit). */
  unit: string;
  /** Whether the scope is one of an `atomaut budget run` command's, which holds only a command. */
  budget: boolean;
  /** Set when the board was refused the process's `io` or `stat` (HEY-367). Its disk figures are then 0 and were not read; with `stat` refused, `ppid`, `started` and the CPU ticks are 0 too and not known. */
  unread?: true;
}>;

/** What the reading reads through: the directories below a cgroup directory, a file's text, and where `/proc` is. */
export type ProcSeams = Readonly<{
  children: (directory: string) => Promise<readonly string[]>;
  read: (path: string) => Promise<string>;
  procRoot: string;
}>;

/** Where a process was listed: its scope, and the run's unit. */
export type Where = Pick<RunProcess, "scope" | "unit" | "budget">;

/** One `/proc` file of a process: its text, or that the board was refused it. Both are unset for a process that ended. */
export type ProcFile = Readonly<{ text?: string; refused?: true }>;

/** A process's fields as its stat line keeps them. */
export type StatFields = { pid: number; comm: string; ppid: number; started: number };

/** Reads the directory of a run's slice, or null when there is none. */
export type SliceDirectory = () => Promise<string | null>;

/** How the processes of the runs are read on the host. */
export type ProcessReads = { processes: (scopes: readonly string[]) => Promise<RunProcess[]>; startOf: (pid: number) => Promise<number | null>; endedChildren: (pid: number) => Promise<ProcessIdentity[]>; hostDisk: () => Promise<DiskBytes | null> };

/** A process named by its pid. */
export type PidRef = { pid: number };

/** The text of a process's stat, io and cmdline files, each where it could be read. */
export type ProcessFiles = { stat: string | undefined; io: string | undefined; cmdline: string };

/** The text of a process's stat and cmdline files, when its io file could not be read. */
export type StatAndCmdline = { stat: string | undefined; cmdline: string };

/** The fields of a process's stat line the board uses. */
export type StatLine = { comm: string; ppid: number; cpuTicks: number; reapedTicks: number; started: number };
