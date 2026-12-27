import type { Readable } from "node:stream";

/** What the board gives `execFile`: the file, its arguments, its options and what hears the answer. */
export type ExecFileArguments = [file: string, commandArguments: unknown, options: unknown, done: (error: unknown, stdout: string, stderr: string) => void];

export type ExecFileCall = (...call: ExecFileArguments) => unknown;

/** What the board gives `spawn`: the file, its arguments and its options. */
export type SpawnArguments = [file: string, commandArguments: unknown, options: unknown];

export type SpawnCall = (...call: SpawnArguments) => unknown;

/** The parts of `node:child_process` the stand-in replaces. */
export type ReplaceableChildProcess = { execFile: ExecFileCall; spawn: SpawnCall };

export type ReadFileCall = (path: unknown, options?: unknown) => Promise<unknown>;

/** The part of `node:fs/promises` the stand-in replaces. */
export type ReplaceableFiles = { readFile: ReadFileCall };

/** What the board reads of a child it spawned: its two streams and, once they have ended, its `close`. It has no pid, so no process group is killed for it. */
export type StoodInChild = { pid?: number; stdout: Readable; stderr: Readable };
