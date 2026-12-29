/** The shapes only `in-copies.ts` makes. */
import type { CopyWatch } from "./copy-watch.ts";
import type { Gate } from "./give-way.types.ts";
import type { Fault, Helpers, Looked, Run, Trying } from "./index.types.ts";
import type { RunClock } from "./run-clock.types.ts";

/** Where the jobs' copies are, with what they are looked at with where they can be, what ends their runs, the run's clock and how far it is. */
export type Copying = Readonly<{ directory: string; copies: string[]; looked: Looked | undefined; signal: AbortSignal; clock: RunClock; done: () => string }>;

/** What runs a trial's jobs and, where the copies can be looked at, what starts further ones. */
export type Jobs = Readonly<{ run: Run; gate: Gate; watch?: CopyWatch; helpers?: Helpers; settle?: () => Promise<void> }>;

/** One look at the copies. */
export type LookNow = () => void;

/** Where the faults are tried, with the `copies` made for the jobs and those of the `faults` that are tried. */
export type Timing = Trying & Readonly<{ copies: string[]; faults: readonly Fault[] }>;
