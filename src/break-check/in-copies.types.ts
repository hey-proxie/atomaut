/** The shapes only `in-copies.ts` makes. */
import type { ReadCopy } from "./copies/copy-use.types.ts";
import type { CopyWatch } from "./copies/copy-watch.ts";
import type { ScopeWatch } from "./copies/copy-watch.types.ts";
import type { Gate } from "./host-share/give-way.types.ts";
import type { Held } from "./host-share/held-cores.types.ts";
import type { Fault, OnSettled, Run, Selection, Tried } from "./index.types.ts";
import type { BreakCheckDependencies, Plan } from "./index/command.types.ts";
import type { Journal } from "./index/journal.types.ts";
import type { ScopeName } from "./index/runner.types.ts";
import type { RunClock } from "./one-run/run-clock.types.ts";
import type { Helpers } from "./trials.types.ts";

/** Where the jobs' copies are, with what they are looked at with where they can be, what ends their runs, the run's clock and how far it is. */
export type Copying = Readonly<{ directory: string; copies: string[]; looked: Looked | undefined; signal: AbortSignal; clock: RunClock; done: () => string }>;

/** What runs a trial's jobs and, where the copies can be looked at, what starts further ones. */
export type Jobs = Readonly<{ run: Run; gate: Gate; watch?: CopyWatch; helpers?: Helpers; settle?: () => Promise<void> }>;

/** One look at the copies. */
export type LookNow = () => void;

/** Where the faults are tried, with the `copies` made for the jobs and those of the `faults` that are tried. */
export type Timing = Trying & Readonly<{ copies: string[]; faults: readonly Fault[] }>;

/** The copies' faults and what they are tried with. */
export type CopyTrial = Readonly<{ dependencies: BreakCheckDependencies; plan: Plan; selection: Selection; scopeName: ScopeName | null; scopeOptions: readonly string[]; isSandboxed: boolean }>;

/** Where the faults are tried, what stops them, and who is told of each as it settles. */
export type Trying = Readonly<{ directory: string; stop: AbortSignal; onSettled?: OnSettled; looked?: Looked | undefined; settledBefore?: number }>;

/** What the copies of a trial are looked at with: what reads them, and the tree of the first one, which a further copy must have too. */
export type Looked = Readonly<{ read: ReadCopy; tree: string }>;

/** What a trial in copies printed, and whether its command could not be used without a fault. */
export type Reported = Readonly<{ report: string; isBroken: boolean }>;

/** The faults of a trial that are still to be tried, and those an earlier run settled. */
export type Remaining = Readonly<{ before: readonly Tried[]; left: readonly Fault[]; journal: Journal }>;

/** The copies of a run under its `directory`, and what ends its runs. */
export type Copied = Readonly<{ directory: string; copies: readonly string[]; isolations: ReadonlyArray<readonly string[]>; held: Held; watch: ScopeWatch | undefined; signal: AbortSignal }>;

/** What keeping the faults as they settle needs. */
export type Keeping = Readonly<{ journal: Journal; settled: Tried[]; stop: AbortSignal; say: (underWay?: number) => void }>;
