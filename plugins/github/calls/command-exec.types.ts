import type { ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";

import type { ExecOptions, ExecResult } from "../../../src/plugins/manifest.ts";

/** The child process a command runs as, with its output piped. */
export type Child = ChildProcessByStdio<null, Readable, Readable>;

/** Overflow: a run's output went past its limit. */
export type Overflow = () => void;

/** Reads the stdout and stderr a run kept. */
export type OutputReader = () => { stdout: string; stderr: string };

/** Reads the text a stream kept. */
export type TextReader = () => string;

/** One command being run, and what to do when it ends. */
export interface CommandRun {
  file: string;
  args: readonly string[];
  options: ExecOptions;
  done: (result: ExecResult) => void;
}

/** A run that is cut short: its child, its timer and the code it ends with. */
export interface CutRun {
  child: Child;
  file: string;
  done: (result: ExecResult) => void;
  code: string;
  timer: ReturnType<typeof setTimeout> | undefined;
}

/** The watch that settles a run when its child exits. */
export interface ExitWatch {
  child: Child;
  timer: ReturnType<typeof setTimeout> | undefined;
  done: (result: ExecResult) => void;
  printed: () => { stdout: string; stderr: string };
}

/** The output a run keeps, up to its limit. */
export interface KeepRun {
  stream: Readable;
  addBytes: (size: number) => number;
  overflowed: () => void;
}
