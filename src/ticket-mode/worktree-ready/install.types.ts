import type { ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";

/** The pnpm child process of a run: no stdin, and its output as readable streams. */
export type PnpmChild = ChildProcessByStdio<null, Readable, Readable>;

/** How one pnpm run ended: whether it passed, and what it printed or why it could not run. */
export interface PnpmResult { ok: boolean; output: string }

/** Runs pnpm with `commandArguments` in `cwd`, ended after `timeoutMs`. */
export type RunPnpm = (commandArguments: string[], cwd: string, timeoutMs: number) => Promise<PnpmResult>;

/** The seams of an install: how pnpm is run, and what both installs may take together, each optional. */
export type InstallSeams = { run?: RunPnpm; budgetMs?: number };

/** Returns what a process stream has printed so far. */
export type OutputOf = () => string;

/** The options a test's worktree machine is made with: the manifest committed after the lockfile, and the dependency's build scripts. */
export type MachineOptions = Readonly<{ manifest?: object; scripts?: Record<string, string> }>;

/** A pnpm call a test recorded: its arguments joined, and the time it was given. */
export type AskedCall = { args: string; timeoutMs: number };

/** Where one pnpm run is made: the folder it runs in, and the time it is given. */
export type RunWhere = Readonly<{ cwd: string; timeoutMs: number }>;

/** A run that is ended after its time, with the way to stop the timer that ends it. */
export type Overrun = Readonly<{ overrun: Promise<PnpmResult>; cancel: Finish }>;

/** Ends a wait or a run and releases what it holds. */
export type Finish = () => void;

/** A condition a test waits for, checked again each time it is asked. */
export type Condition = () => boolean;
