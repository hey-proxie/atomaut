import type { ExecFileOptionsWithStringEncoding } from "node:child_process";
import type { Worker } from "node:worker_threads";

/** A program for the program thread to run. `id` pairs it with its answer. */
export type ProgramRequest = Readonly<{ id: number; file: string; commandArguments: readonly string[]; options: ExecFileOptionsWithStringEncoding; input?: string }>;

/** End the program of the request `abort`. */
export type ProgramAbort = Readonly<{ abort: number }>;

/** What `execFile`'s error says of a failed program, as plain fields a message carries: `signal` is `null` for one that exited with none. */
export type ProgramFailure = Readonly<{ message: string; code?: number | string; signal?: NodeJS.Signals; killed?: boolean }>;

/** What `execFile`'s callback was given on the program thread. */
export type ProgramAnswer = Readonly<{ id: number; error: ProgramFailure | null; stdout: string; stderr: string }>;

/** Takes the answer of one request. */
export type ProgramAnswered = (answer: ProgramAnswer) => void;

/** The program thread as this process holds it. */
export interface ProgramThread {
  isOn: boolean;
  thread: Worker | null;
  asked: number;
  readonly waiting: Map<number, ProgramAnswered>;
}

/** Ends one program. */
export type Abort = () => void;
