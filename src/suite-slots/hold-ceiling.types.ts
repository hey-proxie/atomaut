import type { ChildProcess, SpawnOptions } from "node:child_process";

import type { TextWriter } from "./index.types.ts";

/** A run that holds slot `slot` in `slotDir`, or `named` for a run of named test files, which holds none, and is to be ended at `maxHoldMs`, with `graceMs` between `SIGTERM` and `SIGKILL`; one that does nothing is ended after `idleMs`. */
export interface Watched { pid: number; slot: number | "named"; slotDir: string; label: string; since: number; maxHoldMs: number; graceMs: number; idleMs?: number }

/** Where the ceiling's backstop writes, and the writer that says the run was ended. */
export type CeilingOptions = { output: "inherit" | "ignore"; write: TextWriter; start?: Start };

/** What starts the shells of a slot run: `spawn`, or what a test gives so that it starts none. */
export type Start = (command: string, arguments_: readonly string[], options: SpawnOptions) => ChildProcess;

/** Answers whether the run was ended by the ceiling, and ends what is left of its tree. */
export type CeilingEnd = () => boolean;

/** Sends the tree the `SIGKILL` that is still owed to it. */
export type KillStep = () => void;
