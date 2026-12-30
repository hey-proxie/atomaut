import type { ChildProcess } from "node:child_process";

/** The output of `budget run`, which can be lost while it waits or runs its command. */
export type Output = Readonly<{
  /** Do `act` when the output is lost, at once when it already is, in place of whatever was to be done before. */
  whenLost: (act: Act) => void;
}>;

/** A stream whose failed write says the output is lost. */
export type FailingStream = Readonly<{ on: (event: "error", listener: WriteFailed) => unknown }>;

/** What tells that the output is lost, and what is done then when no command runs; each has this process's own by default. */
export type OutputWatch = Readonly<{
  streams?: readonly FailingStream[];
  isReaderGone?: ReaderLook;
  abandon?: Act;
}>;

/** How a command is run: what says its output is lost, what ends the rest of it once its processes have ended after an interrupt, and the out-of-memory score it starts with. */
export type Interruptible = Readonly<{ output: Output; stopRest?: StopRest; graceMs?: number; oomScore?: number }>;

/** A process as it was seen: its pid and, to tell a pid the kernel gave again, when it started. */
export type Seen = Readonly<{ pid: number; started: number }>;

/** What a failed write of a stream is told to. */
export type WriteFailed = (error: NodeJS.ErrnoException) => void;

/** The signal an interrupt sends first, and how long what it was sent to has to end before `SIGKILL`. */
export type Ending = Readonly<{ signal: NodeJS.Signals; graceMs: number }>;

/** What is done, with nothing to say of it. */
export type Act = () => void;

/** What ends the rest of an interrupted command, such as what its scope still holds. */
export type StopRest = () => Promise<unknown>;

/** Whether a reader of the output is gone. */
export type ReaderLook = () => boolean;

/** A command's exit code to be, and what ends the listening for interrupts of it. */
export type Settling = Readonly<{ code: Promise<number>; stopListening: Act }>;

/** An interrupt under way: the signal it began with, the exit status it answers in place of the command's, and when all it was sent to has ended. */
export type Begun = Readonly<{ signal: NodeJS.Signals; answer: number | null; ended: Promise<void> }>;

/** Spawns a command's child. */
export type Spawn = () => ChildProcess;
