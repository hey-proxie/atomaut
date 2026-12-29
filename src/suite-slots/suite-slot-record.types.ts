import type { TextWriter } from "./index.types.ts";

/** The run that has just taken slot `slot` of `slotDir`. */
export interface AcquiredRun { slotDir: string; slot: number; pid: number; label: string; at: number; write: TextWriter }

/** A run of `slotDir` that has held slot `slot`, or run with none when it is `named` test files, for `heldMs`, which is too long. */
export interface Overrun { slotDir: string; slot: number | "named"; pid: number; label: string; heldMs: number; at: number; write: TextWriter }

/** A run that waits for a slot: its process, when it began waiting (ms), the process's start time as `/proc` counts it (to tell it from a later process with the same pid), and its label. */
export interface Waiting { pid: number; began: number; startTime: string; label: string }

/** A wait to record: the slot directory it is in, the waiting process, when it began, its label, and where a failure to record it is said. */
export interface WaitRecord { dir: string; pid: number; began: number; label: string; write: TextWriter }

/** A slot that is locked now, and what its holder recorded: its process, when it took it (ms) and its label. */
export interface Holder { slot: number; pid: number | null; since: number | null; label: string }

/** A test run or a typecheck that is running and holds no slot. */
export interface UnslottedRun { pid: number; nice: number; kind: "rstest" | "tsc"; command: string }

/** One live process, as `/proc` shows it. */
export interface LiveProcess { pid: number; ppid: number; nice: number; argv: string[] }

/** Where a slot's lock file is, as `stat` names it: its device and its inode. */
export type SlotFile = Readonly<{ dev: number; ino: number }>;
