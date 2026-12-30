import type { RunProcess } from "../host-pressure/host-readings/run-processes.types.ts";
import type { Command } from "./commands.types.ts";

/** What became of one telling: `told`; `later`, the run does not wait on it now; `refused`, the pane or the transcript could not be used; `never`, there is nothing to tell of this command. */
export type Told = "told" | "later" | "refused" | "never";

/** What the guard is told to say: the background task it is about, and the line. */
export type StalledNotice = Readonly<{ task: string; text: string }>;

/** A file's size and modification time. */
export type FileState = Readonly<{ size: number; mtimeMs: number }>;

/** What the guard reads and does. `links` are the targets of a process's fd 1 and fd 2, and `fileState` is null for what is no regular file. */
export type GuardSeams = Readonly<{
  processes: (scopes: readonly string[]) => Promise<readonly RunProcess[]>;
  links: (pid: number) => Promise<readonly string[]>;
  fileState: (path: string) => Promise<FileState | null>;
  slotWaiters: () => readonly Readonly<{ pid: number; startTime: string }>[];
  fleetCommand: () => readonly string[];
  frozen: () => readonly string[];
  tell: (unit: string, notice: StalledNotice) => Promise<Told>;
  log: (line: string) => void;
}>;

/** The marks: how long still, how often looked at, the CPU that still counts as none (`idleTicks` plus `idleShare` of one core since the baseline), and how long after a refusal it asks again. A test shortens them; they are no host setting. */
export type GuardOptions = Readonly<{ stallAfterMs: number; lookEveryMs: number; idleTicks: number; idleShare: number; retryAfterMs: number }>;

/** Where a command's clock started. */
export type Baseline = Readonly<{ since: number; ticks: number; files: string }>;

/** A command of a run, and where it stands. */
export type Seen = Readonly<{ unit: string; command: Command; key: string; baseline: Baseline }>;

/** A command with the unit of the run it is of. */
export type UnitCommand = Readonly<{ unit: string; command: Command }>;

/** A process of the run that the guard may wait for, by its pid and start time. */
export type SlotWaiter = Readonly<{ pid: number; startTime: string }>;

/** A notice the guard was told to say, and the look time it was told at. */
export type TimedNotice = StalledNotice & { at: number };

/** The place of a made-up process in a test's tree: its pid and the pid above it. */
export type ProcessPlace = Readonly<{ pid: number; ppid: number }>;

/** A test's pause before the next look, which lets the guard settle. */
export type EachLook = () => void;
