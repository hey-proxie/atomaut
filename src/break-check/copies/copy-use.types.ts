/** The shapes of what the copies of a break check are seen to use. */
import type { Clock } from "../index.types.ts";

/** What one reading of a copy's scope says: the CPU time and the stalls it has counted since it started, in microseconds, and the memory it holds that the kernel cannot take back. */
export type Reading = Readonly<{ cpuMicros: number; cpuStallMicros: number; ioStallMicros: number; heldBytes: number }>;

/** The part of a reading that says how long the copy stalled. */
export type Stalls = Pick<Reading, "cpuStallMicros" | "ioStallMicros">;

/** The reading of the copy in the scope `scope`, or null where it cannot be read. */
export type ReadCopy = (scope: string) => Promise<Reading | null>;

/** What the copies that run use: how many there are, the cores they ask for together, and what they hold together. */
export type Look = Readonly<{ scopes: readonly string[]; demand: number; bytes: number }>;

/** What a copy came to by its last look: how long it had run, how much of that it waited, how much it stalled, and the most it was seen to hold. */
export type CopyRun = Readonly<{ overMs: number; waitedMs: number; stalledMs: number; mostBytes: number }>;

/** A copy that runs. `work` is the CPU time and the stalls of `at`, in microseconds, and `since` when it started, moved on by the time break-check was stopped. */
export type Running = Readonly<{ since: number; at: number; work: number; seen: CopyRun }>;

/** A copy after a reading of it, and the cores it asked for since the one before. */
export type ReadAt = Readonly<{ demand: number; next: Running }>;

/** Whether the copy that ended was stopped by its memory limit. */
export type Ending = Readonly<{ isMemoryStopped: boolean }>;

/** One copy at a look: the cores it asks for and the bytes it holds. */
export type CopySeen = Readonly<{ scope: string; demand: number; bytes: number }>;

/** When a reading was made, and how long break-check had been stopped before it. */
export type Noting = Readonly<{ at: number; stopped: number }>;

/** What reads the copies, at most every `everyMs`, by `now`. */
export type UseSetup = Readonly<{ read: ReadCopy; now: Clock; everyMs: number }>;
