import type { TextWriter } from "./index.types.ts";

/** A run that holds slot `slot` in `slotDir` and is to be ended at `maxHoldMs`, with `graceMs` between `SIGTERM` and `SIGKILL`. */
export interface Watched { pid: number; slot: number; slotDir: string; label: string; since: number; maxHoldMs: number; graceMs: number }

/** Where the ceiling's backstop writes, and the writer that says the run was ended. */
export type CeilingOptions = { output: "inherit" | "ignore"; write: TextWriter };

/** Answers whether the run was ended by the ceiling, and ends what is left of its tree. */
export type CeilingEnd = () => boolean;

/** Sends the tree the `SIGKILL` that is still owed to it. */
export type KillStep = () => void;
