import type { ExecFileSyncOptions } from "node:child_process";
import type { readFileSync } from "node:fs";

/** A grep check: the pattern, the paths to search, and any extra `git grep` flags. */
export type GrepTask = { kind: "grep", pattern: string, paths: string[], flags?: string[] };
/** A read check: one file range, from a 1-indexed offset for a number of lines. */
export type ReadTask = { kind: "read", path: string, offset?: number, limit?: number };
/** A `gh` check: the arguments of one `gh` call, run as given. */
export type GhTask = { kind: "gh", args: string[] };
/** One check of the batch, as plain data. */
export type Task = GrepTask | ReadTask | GhTask;
/** The outcome of one task: its output, or the first line of why it failed. */
export type Result = { task: Task, ok: true, output: string } | { task: Task, ok: false, error: string };
/** Starts a command and returns its standard output. */
export type RunCommand = (command: string, arguments_: string[], options: ExecFileSyncOptions) => string;
/** The inputs of a batch: the directory to run in, and the seams a test replaces. */
export type SurveyOptions = { cwd: string; run?: RunCommand; readFile?: typeof readFileSync; };
/** The inputs of one grep task: the directory git runs in and the runner. */
export type RunGrepOptions = { cwd: string; run: RunCommand; };
/** The inputs of one read task: the directory the path is relative to and the reader. */
export type RunReadOptions = { cwd: string; readFile: typeof readFileSync; };
/** The inputs of one gh task: the directory the survey was aimed at. */
export type RunGhOptions = { cwd: string; };
/** A failed spawn that may carry the exit status of the command. */
export type ExitStatusCause = { status?: number };
/** A caught failure that may carry a message. */
export type MessageCause = { message?: unknown };

/** A task whose kind none of the above takes, as far as it can be named. */
export type UnknownTask = { kind?: unknown };
