import type { RunProcess } from "../host-readings/run-processes.types.ts";

export type HoldResource = "io" | "cpu";

/**
 * Which figure of a process a hold adds up, in place of the one of its resource. With `reapedIntoParent` the kernel adds a child's figure to its parent's when the child is reaped, as `/proc/<pid>/io` does: what the hold had already
 * read of an ended child is then taken off the nearest ancestor that lives, so it is not counted twice and what the child did before the hold is not the hold's.
 */
export type Counting = Readonly<{ of: (process: RunProcess) => number; reapedIntoParent: boolean }>;

/**
 * What one process has added up to in a hold: the process, its own total, the reading at the last look that could read it (so a look adds only what is new; null when none did), the sum over its ended children with what theirs had, the
 * largest one of them, and whether it is the pane's shell or the agent, which are never stopped. `owed` is what ended children added to a figure that could not be read then, and `carried` what they added that the figure had not grown by at the last look. `ticks` are the CPU ticks last known, its reaped children's
 * included, and `ticksFrom` those at the start of the clocks; both are null while the process's `stat` was never read.
 */
export type Tally = { process: RunProcess; total: number; last: number | null; owed: number; carried: number; ticks: number | null; ticksFrom: number | null; endedSum: number; endedMax: number; guarded: boolean };

/** A process that ended: as it was last seen, and its tally. */
export type Ended = Readonly<{ process: RunProcess; tally: Tally }>;

/** What of an ended process's tally passes to a living one. */
export type AmountOf = (tally: Tally) => number;

/** What a choice is made from: the processes that run now, each one's tally, the keys of the processes this hold stopped and those of their ancestors. */
export type Standing = Readonly<{ processes: readonly RunProcess[]; tallyOf: (process: RunProcess) => Tally; stopped: ReadonlySet<string>; aboveStopped: ReadonlySet<string> }>;

/** What ended processes pass to a living one, by its key: `child` is the topmost of them. */
export type Passed = Readonly<{ child: RunProcess; heir: string; amount: number }>;

/** What an ended child that may not be reaped yet will add to the figure of its heir, by its key: unbounded when the child ended before anything of it was read. */
export type Owed = Readonly<{ child: ProcessIdentity; heir: string; amount: number }>;

/** The ended processes and the keys of the living ones, each by pid. */
export type Family = Readonly<{ ended: ReadonlyMap<number, Ended>; living: ReadonlyMap<number, string> }>;

/** A child that had ended, unreaped, before the first look, with its parent. */
export type EndedBefore = Readonly<{ child: ProcessIdentity; parent: RunProcess }>;

/**
 * What a look found beside the processes: how many starts wait, the units of the frozen runs (a parent among them has reaped nothing yet, so what its ended children added is owed until it is thawed), the keys of the ended children
 * that still stand, and, at the first look, those that had already ended.
 */
export type Look = Readonly<{ starts: number; frozen: ReadonlySet<string>; standing: ReadonlySet<string>; endedBefore: readonly EndedBefore[] }>;

/** The processes of one run as a tree: by pid, the children of each pid, and each one's tally. */
export type Tree = Standing & Readonly<{ byPid: ReadonlyMap<number, RunProcess>; children: ReadonlyMap<number, readonly RunProcess[]> }>;

/**
 * What the board stops: the command named, with the figure it is named for (its own, or its tree's when it is stopped with what runs below it), the processes below it that are stopped too, and the keys of its ancestors.
 */
export type Choice = Readonly<{ command: Readonly<Pick<Tally, "process" | "total">>; below: readonly RunProcess[]; above: readonly string[] }>;

/** The run named for a hold: its unit, what its processes added up to, its share of all runs', and its heaviest running process (what is stopped is the {@link Choice}; null when the share is under half, or none runs that may be stopped). */
export type Cause = Readonly<{ unit: string; figure: number; share: number; command: Tally | null }>;

/** A process as its pid and start time name it: the pid alone may be reused. */
export type ProcessIdentity = { pid: number; started: number };
