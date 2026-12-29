import type { ChildProcess } from "node:child_process";

import type { ServedBoard } from "./suite-board.test.support.types.ts";

/** The work of a case, which settles to `T` when it is done. */
export type CaseBody<T = void> = () => Promise<T>;

/** A check that a wait repeats until it holds. */
export type Condition = () => boolean;

/** Puts back what a helper changed, once it is called. */
export type Restore = () => void;

/** Receives the text written to a stream. */
export type TextKeeper = (text: string) => void;

/** A process a case starts: its child, and what it shows of its state. */
export interface Run { child: ChildProcess; proceeded: () => boolean; slot: () => string; said: () => string; release: () => void; exited: Promise<number | null> }

/** A host on which two runs hold slots, its board, and what was read while they started. */
export interface FullHost { dir: string; board: ServedBoard; runs: Run[]; second: Run; recorded: string[][]; report: string; firstPid: number }

/** The settings of one run a case starts: the variables it has over its slot environment. */
export interface StartRunOptions { extra?: Record<string, string | undefined> }

/** The memo of the one full host of a file: once filled, it is kept for every case that reads it. */
export type FullHostMemo = { filled?: Promise<FullHost> };

/** A run whose parent is a `sleep` that reaps nothing, with the pid of the run under it. */
export type UnreapedRun = { pid: number; parent: ChildProcess };

/** What one command-line call in this process gave back: its status and what it wrote. */
export type CliOutcome = { status: number; stdout: string; stderr: string };

/** A process of a fake `/proc`: its pid, its parent, its command line and its environment. */
export type FakeProcess = [pid: number, ppid: number, argv: string[], environ?: string];
