import type { RunProcess } from "../host-pressure/host-readings/run-processes.types.ts";

/** A process with what its stdout and stderr lead to: the targets of its fd 1 and fd 2 that could be read. */
export type Linked = Readonly<{ process: RunProcess; links: readonly string[] }>;

/** One command: the id of its background task, its first root, every process of its trees, that root first, and whether a process of it is unknown to the board. */
export type Command = Readonly<{ task: string; root: RunProcess; tree: readonly Linked[]; unknown: boolean }>;

/** What tells a wait that is meant from a hang: the client of the fleet, and whether a process waits for a suite slot. */
export type Purposes = Readonly<{ fleetCommand: readonly string[]; waitsForSlot: (process: RunProcess) => boolean }>;

/** Whether a command's tree holds what the board may not know. */
export type UnknownTest = (tree: readonly Linked[]) => boolean;

/** When a command has stood still: since when, and the time now. */
export type StillSince = Readonly<{ since: number; now: number }>;
