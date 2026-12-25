import type { RunProcess } from "./run-processes.types.ts";

export type HoldResource = "io" | "cpu";

/**
 * Which figure of a process a hold adds up, in place of the one of its resource. With `reapedIntoParent` the kernel adds a child's figure to its parent's when the child is reaped, as `/proc/<pid>/io` does: what the hold had already
 * read of an ended child is then taken off the nearest ancestor that lives, so it is not counted twice and what the child did before the hold is not the hold's.
 */
export type Counting = Readonly<{ of: (process: RunProcess) => number; reapedIntoParent: boolean }>;

/** What one process has added up to in a hold: the process, the total, the reading at the previous look (so a look adds only what is new), and whether it is the pane's shell or the agent, which are never stopped. */
export type Tally = { readonly process: RunProcess; total: number; last: number; guarded: boolean };

/** A process that ended: as it was last seen, and its last reading. */
export type Ended = Readonly<{ process: RunProcess; last: number }>;

/** The run named for a hold: its unit, what its processes added up to, its share of all runs', and its heaviest command (null when the share is under half, or none runs that may be stopped). */
export type Cause = Readonly<{ unit: string; figure: number; share: number; command: Tally | null }>;

/** A process as its pid and start time name it: the pid alone may be reused. */
export type ProcessIdentity = { pid: number; started: number };
