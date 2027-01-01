/** The shapes of the trials: what the faults are tried with, a fault under trial, the further jobs, and what the trials came to. */
import type { RunWait } from "./copies/copy-watch.types.ts";
import type { Choice } from "./faults/chosen-faults.types.ts";
import type { GaveWay } from "./host-share/give-way.types.ts";
import type { Clock, Fault, OnSettled, Outcome, Run, RunEnd, Selection, Tried } from "./index.types.ts";
import type { Observed, Unrun, Verdict } from "./index/verdict.types.ts";

/** What one job does until it has no more to do. */
export type Working = (shared: SharedTrials, job: number) => Promise<void>;

/** A further job, and what says whether it is wanted and makes its copy ready. */
export type Further = Readonly<{ job: number; helpers: Helpers }>;

/** How many jobs are under way. */
export type LiveJobs = () => number;

/** The test `files` of one batch, and the `job` that runs them. */
export type Batch = Readonly<{ job: number; files: readonly string[] }>;

/** What the faults are tried with. */
export type Trials = Readonly<{
  faults: readonly Fault[];
  tests: Selection["files"];
  jobs: number;
  /** When the whole run's time ends, on the clock `now` reads. */
  deadline: number;
  now: Clock;
  run: Run;
  /** The test files the change adds or changes, which are tried first. */
  changed?: ReadonlySet<string>;
  /** The command is run as it stands, so its one unbroken run decides every fault. */
  isWholeCommand?: boolean;
  /** Told of each fault as it settles, and of the copies under way where further ones may be started. */
  onSettled?: OnSettled;
  /** What starts further jobs beside the first `jobs` (HEY-533); left out, none is. */
  helpers?: Helpers;
}>;

/** The jobs of a trial: the faults that wait for one, the jobs under way, and how to start a further one. */
export type Team = Readonly<{ waiting: () => number; live: () => number; add: () => void }>;

export type Helpers = Readonly<{
  /** Told once the first jobs run how to start further ones; the answer says that none is wanted any more. */
  join: (team: Team) => () => void;
  /** Whether a further job may take another batch. */
  isWanted: () => boolean;
  /** Make ready the copy of the further job `job`; false when none can be made. */
  prepare: (job: number) => Promise<boolean>;
}>;

/** An unbroken run that can be compared with, or why there is none. */
export type Unbroken = Readonly<{ observed: Observed; wallMs: number }> | Readonly<{ why: string; end?: RunEnd }>;

/** Why a command cannot be tried against any fault, and the last lines its run without one printed. */
export type Broken = Readonly<{ why: string; tail: string }>;

/** What the jobs of one trial share. */
export type SharedTrials = Trials & Readonly<{
  waiting: Waiting[];
  tried: Tried[];
  unbroken: Map<string, Promise<Unbroken>>;
  alreadyFailing: Set<string>;
  problems: Set<string>;
}>;

/** One fault under trial: `of` test files reach it, `ran` of them have passed with it, `isSkipped` says one of those was skipped with it, `already` has the tests skipped without it, `isFailing` says one failed without it where none passed, and `unverdicted` of the change's own have given no verdict yet. `setAside` is why a run of those could not be used. */
export type Attempt = Readonly<{ fault: Fault; of: number; ran: number; isSkipped: boolean; already: Unrun; isFailing?: boolean; unverdicted: number; setAside?: string }>;

/** A verdict of a run that said nothing against its fault. */
export type Silent = Extract<Verdict, { kind: "passed" | "blind" }>;

/** What puts a source's tests in order: the source `file`, and the test files the change adds or changes. */
export type Ordering = Readonly<{ file?: string; changed?: ReadonlySet<string> }>;

/** A run of `files` that said nothing, `isOfChanged` when they are the change's own. */
export type Passing = Readonly<{ files: readonly string[]; isOfChanged: boolean }>;

/** The run of `files` that came to `verdict`. */
export type BatchRun = Readonly<{ files: readonly string[]; verdict: Verdict | Outcome | Unmade }>;

/** A run that could not be made, since its run without a fault cannot be compared with. */
export type Unmade = Readonly<{ kind: "unusable"; why: string }>;

/** A fault, numbered `at`, with the batches of tests still to try it against. */
export type Waiting = Readonly<{ at: number; attempt: Attempt; batches: readonly string[][]; isRetry?: boolean }>;

/** A run whose time limit says nothing, since the host was too busy. */
export type Crowded = Readonly<{ kind: "crowded" }>;

/** A fault a job is trying. */
export type Turn = Readonly<{ job: number; fault: Fault }>;

/** What a fault under trial came to. */
export type Settled = Readonly<{ attempt: Attempt; outcome: Outcome }>;

export type TrialResults = Readonly<{
  tried: readonly Tried[];
  /** Tests that failed with no fault: they are left out. */
  alreadyFailing: readonly string[];
  /** Why unbroken runs could not be used, each once. */
  problems: readonly string[];
  /** Whether a fault a failing test caught gets a row too, as with the worker's own faults. */
  isEveryRow?: boolean;
  /** What was chosen of the faults, where not all of them are tried. */
  choice?: Choice | undefined;
  /** The command given after `--` cannot be used without a fault: none was tried or settled. */
  broken?: Broken;
  /** How long the runs that were looked at waited, where the copies were looked at. */
  waits?: readonly RunWait[];
  /** How often and how long the check gave way to other runs. */
  gaveWay?: GaveWay;
}>;
