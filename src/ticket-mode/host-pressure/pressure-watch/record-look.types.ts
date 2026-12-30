import type { RunProcess } from "../host-readings/run-processes.types.ts";
import type { ProcessIdentity } from "./hold.types.ts";

/** A process's start time now, or null when it is gone. */
export type StartOf = (pid: number) => Promise<number | null>;

/** What a look is read through: the processes of all runs, a start time, and a process's children that have ended and are not reaped. */
export type LookReads = Readonly<{ processes: () => Promise<readonly RunProcess[]>; startOf: StartOf; endedChildren: (pid: number) => Promise<readonly ProcessIdentity[]> }>;

/** What the board knows at a look: how many starts wait, and the units of the frozen runs. */
export type LookFacts = Readonly<{ starts: number; frozen: () => readonly string[] }>;
