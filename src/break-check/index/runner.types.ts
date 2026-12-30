/** The shapes of running the tests in a copy: of `runner.ts`. */
import type { UnitControl } from "../../ticket-mode/jobserver/index.types.ts";
import type { ScopeWatch } from "../copies/copy-watch.types.ts";
import type { CopyKind, CopyPart, TakePart } from "../host-share/held-cores.types.ts";
import type { RunEnd, Selection } from "../index.types.ts";
import type { LimitedEnd } from "./limited-run.types.ts";

export type RunnerSetup = Readonly<{
  /** The run's own directory, for the reports and the list of scopes. */
  directory: string;
  /** One copy for each job; a further job's is added when it is made. */
  copies: readonly string[];
  /** Told of each run's scope, where the copies are looked at. */
  watch?: ScopeWatch;
  selection: Selection;
  memoryBytes: number;
  /** Takes each run's part of the cores held: its quota, and what its environment is told beside the usual. */
  takePart: TakePart;
  /** What `systemd-run` is given beside a scope's name and properties. */
  scopeOptions?: readonly string[];
  /** For each job, what its test commands are started through, which keeps them from acting on this host. */
  isolations: ReadonlyArray<readonly string[]>;
  /** The scope of the run numbered `count`, or null where no scope can be made. */
  scopeName: ScopeName | null;
  control: UnitControl;
  signal: AbortSignal;
  /** The folder of a copy that the command runs in, from the copy's root; "" for the root. */
  folder: string;
}>;

export type ScopeName = (count: number) => string;

/** A file that holds `text` while something runs, and `original` afterwards. */
export type Rewritten = Readonly<{ path: string; text: string; original: string }>;

export type RunInCopy = () => Promise<RunEnd>;

/** The scope of one run, where one can be made, and where its report is written. */
export type Made = Readonly<{ scope: string | null; report: string }>;

/** A runner's setup, with which runner its run without a fault showed, and the part of the cores of the run under way. */
export type Seeing = RunnerSetup & Readonly<{ seen: Set<"unittest">; part: CopyPart }>;

/** Where one run goes: its scope, and the quota each unbroken run had, by its test files. */
export type Placed = Readonly<{ scope: string | null; unbrokenQuotas: Map<string, number>; kind: CopyKind }>;

/** A run that ended in a watched scope, and whether the host was too busy for its time limit. */
export type Watched = Readonly<{ end: LimitedEnd; isCrowded: boolean }>;

/** A run that ended, and what was made for it. */
export type Ran = Readonly<{ end: LimitedEnd; made: Made }>;
