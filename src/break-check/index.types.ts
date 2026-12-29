import type ts from "typescript";

import type { UnitControl } from "../ticket-mode/jobserver/index.types.ts";
import type { Choice } from "./choice.types.ts";
import type { ReadCopy } from "./copy-use.types.ts";
import type { RunWait, ScopeWatch } from "./copy-watch.types.ts";
import type { GaveWay, Slot } from "./give-way.types.ts";
import type { CopyKind, CopyPart, Held, Shares, TakePart } from "./held-cores.types.ts";

/** One run of changed lines: the new file's lines `from` to `to`, both counted, and the text the old file had in their place. */
export type Hunk = Readonly<{ from: number; to: number; removed: string }>;

/** A file the diff adds or changes, by its path in the checkout, with the lines that changed. `oldPath` is where it was, null for a new one. */
export type ChangedFile = Readonly<{ path: string; oldPath: string | null; hunks: readonly Hunk[] }>;

/** One small fault: replace `source.slice(start, end)` of `file` with `text`. `words` says what it does, and `line` where. */
export type Fault = Readonly<{
  file: string;
  line: number;
  words: string;
  start: number;
  end: number;
  text: string;
  isData?: boolean;
  /** A hash of the file's text as the fault was placed in it: a file that has changed since is not broken at this place. */
  sourceHash?: string;
  /** Why this fault is `not-run` without any run of the tests. */
  unrunnable?: string;
}>;

/** A replacement of `from..to`, told as `words`; `anchor` is the node that must be new for the fault to be tried, and `context` the node whose text says whether it is. */
export type Edit = Readonly<{ anchor: ts.Node; from: number; to: number; text: string; words: string; context?: ts.Node; isData?: boolean }>;

/** The edits one operator makes of a node, and which nodes of a file are left unbroken. */
export type Breaking = Readonly<{ operators: ReadonlyArray<(node: ts.Node) => Edit[]>; isLeft: (node: ts.Node) => boolean }>;

/** A test file that reaches a source file, and how many imports lie between them: 0 is the file itself. */
export type ReachingTest = Readonly<{ test: string; distance: number }>;

/** What a repository's `scripts/tests-reaching.ts` answers. */
export type Selection = Readonly<{
  /** The test command; the test files follow it. */
  command: readonly string[];
  /** What is added to end a run at its first failing test. */
  bailArguments: readonly string[];
  /** The name in the environment that says where the command writes its JSON report. */
  reportName: string;
  files: Readonly<Record<string, readonly ReachingTest[]>>;
  /** The command is run as it stands, with no test file after it (a command given after `--`). */
  isWholeCommand?: boolean;
  /** No report is read: the exit code and the output say how the run ended. */
  isByExitCode?: boolean;
}>;

/** The part of rstest's JSON report that is read. */
export type TestReport = Readonly<{ tests?: ReadonlyArray<Readonly<{ testPath: string; fullName: string; status: string }>> }>;

/** The tests of one run, each named by its file and title. */
export type Observed = Readonly<{ passed: ReadonlySet<string>; failed: ReadonlySet<string>; skipped: ReadonlySet<string>; ran: number }>;

export type Verdict =
  | Readonly<{ kind: "caught" }>
  | Readonly<{ kind: "passed"; isSkipped: boolean }>
  | Readonly<{ kind: "blind"; isSkipped: boolean }>
  | Readonly<{ kind: "not-run"; why: string }>;

/** Why a run ended before its command did: one of its own two limits, or something else. */
export type Stop = "memory" | "time" | "host" | "deadline" | "paused" | "changed";

/** How one run of the tests ended: null `stopped` when the command ended by itself, null `report` when it wrote none. */
export type RunEnd = Readonly<{
  stopped: Stop | null;
  report: TestReport | null;
  wallMs: number;
  /** The last lines of what a command given after `--` printed. */
  tail?: string;
  /** The exit code, where it decided the result. */
  exit?: number;
  /** The exit code decided, and the output is of no runner break-check knows. */
  isUnknownRunner?: boolean;
  /** The time limit the run was held to, where it had one. */
  timeLimitMs?: number;
  /** The time limit was reached by a run that more copies than cores ran beside, and that stalled for at least half of its time, so it says nothing (HEY-533). */
  isCrowded?: boolean;
}>;

/** One run of the tests: of `files`, in the copy of job `job`, with `fault` or without one. */
export type RunRequest = Readonly<{ job: number; files: readonly string[]; fault: Fault | null; timeLimitMs: number | null; bail: boolean }>;

export type Run = (request: RunRequest) => Promise<RunEnd>;

export type Clock = () => number;

/** What a fault came to. The `unverdicted` of a `partial` one counts the test files the change adds or changes that reach it and gave no verdict. */
export type Outcome =
  | Readonly<{ kind: "caught"; exit?: number; isUnknownRunner?: boolean }>
  | Readonly<{ kind: "limit"; limit: "memory" | "time"; limitMs: number }>
  | Readonly<{ kind: "not-caught"; isSkipped: boolean }>
  | Readonly<{ kind: "partial"; ran: number; of: number; isSkipped: boolean; unverdicted: number }>
  | Readonly<{ kind: "no-test" }>
  | Readonly<{ kind: "not-run"; why: string }>;

export type Tried = Readonly<{ fault: Fault; outcome: Outcome }>;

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

/** How a command ended, and the last of what it printed where that was asked for. */
export type LimitedEnd = Readonly<{ stopped: Stop | null; code: number | null; output: string }>;

/** What the jobs of one trial share. */
export type SharedTrials = Trials & Readonly<{
  waiting: Waiting[];
  tried: Tried[];
  unbroken: Map<string, Promise<Unbroken>>;
  alreadyFailing: Set<string>;
  problems: Set<string>;
}>;

/** One fault under trial: `of` test files reach it, `ran` of them have passed with it, `isSkipped` says one was skipped, and `unverdicted` of the change's own have given no verdict yet. `setAside` is why a run of those could not be used. */
export type Attempt = Readonly<{ fault: Fault; of: number; ran: number; isSkipped: boolean; unverdicted: number; setAside?: string }>;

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

/** The words of each kind of outcome, or null for one that gets no row. */
export type ResultWords = Readonly<{ [Kind in Outcome["kind"]]: (outcome: Extract<Outcome, { kind: Kind }>, memoryBytes: number) => string | null }>;

/** What one run is held to: `timeLimitMs` null for none, and `quotaPercent` the CPU time of its scope as percent of one core, absent for no quota. */
export type Limits = Readonly<{ memoryBytes: number; timeLimitMs: number | null; quotaPercent?: number }>;

/** A copy's share of the cores break-check holds: the quota of its scope, and what its environment is told. */
export type CopyShare = Readonly<{ quotaPercent: number; told: NodeJS.ProcessEnv }>;

export type LimitedRun = Limits & Readonly<{
  command: readonly string[];
  cwd: string;
  environment: NodeJS.ProcessEnv;
  /** The name of the systemd scope to run in, or null where none can be made. */
  scope: string | null;
  control: UnitControl;
  /** Aborts when the whole run's time ends, or break-check is stopped. */
  signal: AbortSignal;
  /** What `systemd-run` is given beside the scope's name and properties. */
  scopeOptions?: readonly string[];
  /** Whether the last of what it prints is kept. */
  isCaptured?: boolean;
}>;

/** A process of the host, with its resident memory. */
export type HostProcess = Readonly<{ pid: number; parent: number; bytes: number }>;

/** How a child process ended. */
export type Ended = Readonly<{ code: number | null; signal: NodeJS.Signals | null }>;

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

export type Options = Readonly<{
  base: string;
  selector: string | null;
  minutes: number;
  memoryBytes: number;
  /** The test command given after `--`, or null for the selector's. */
  command: readonly string[] | null;
  /** The file of the worker's own faults, as it was given, or null. */
  faultsFile: string | null;
  reportName: string | null;
  /** Ignored paths of the checkout to link into each copy, as they were given. */
  links: readonly string[];
  isFresh: boolean;
}>;

/** A checkout with something to try. */
export type Found = Readonly<{
  root: string;
  /** Null when a command was given. */
  selector: string | null;
  options: Options;
  faults: readonly Fault[];
  /** What was chosen of the faults there are, where `faults` are not all of them. */
  choice?: Choice | undefined;
  /** The files the change adds or changes, which a selector's test files are ordered by; none with a command. */
  changed: readonly string[];
  /** The folder the command runs in, from the root; "" for the root. */
  folder: string;
  /** What is linked into each copy. */
  linked: Linked;
  /** The faults file, from the root, which the copies leave out; null when there is none inside the checkout. */
  leftOut: string | null;
  /** What the reader has to know beside the table. */
  notes: readonly string[];
}>;

/** The faults of a change, and how many lines of each of its files changed: null for the worker's own faults. */
export type Listing = Readonly<{ faults: readonly Fault[]; changedLines: ReadonlyMap<string, number> | null }>;

/** The paths of a checkout, from its root, that a copy links to: the `node_modules` directories, and whatever `--link` named. */
export type Linked = Readonly<{ packages: readonly string[]; paths: readonly string[] }>;

/** What the faults are tried from, `jobs` at a time, in the suite `slot`. `since` is when the whole run's time started. */
export type Plan = Found & Readonly<{ jobs: number; since: number; slot: Slot }>;

export type CanScope = (properties: readonly string[]) => Promise<boolean>;

export type Say = (text: string) => void;

export type BreakCheckDependencies = Readonly<{
  cwd: string;
  environment: NodeJS.ProcessEnv;
  print: Say;
  complain: Say;
  /** Whether a scope of its own can be made here with these properties. */
  canScope: CanScope;
  /** The path of this process's own cgroup, or null when it cannot be read; left out, it cannot. */
  cgroup?: () => string | null;
  /** How many cores this process may run on; left out, what the machine says. */
  cores?: () => number;
  control: UnitControl;
  /** Whether a sandbox can be made here for the runs of the tests. */
  canSandbox: SandboxProbe;
  /** How long a suite slot is waited for before the host counts as busy; left out, 3 minutes. */
  slotWaitMs?: number;
  /** How an elastic lease is asked for its cores. */
  shares?: Shares;
}>;

/** A checkout, and the commit its change is measured from. */
export type Checkout = Readonly<{ root: string; since: string }>;

/** The copies' faults and what they are tried with. */
export type CopyTrial = Readonly<{ dependencies: BreakCheckDependencies; plan: Plan; selection: Selection; scopeName: ScopeName | null; scopeOptions: readonly string[]; isSandboxed: boolean }>;

export type RunInCopy = () => Promise<RunEnd>;

/** The scope of one run, where one can be made, and where its report is written. */
export type Made = Readonly<{ scope: string | null; report: string }>;

/** Whether a test is skipped that would have said whether a fault is caught. */
export type Skipping = Readonly<{ isSkipped: boolean }>;

export type ResultOf = (outcome: Outcome, memoryBytes: number) => string | null;

export type StatusPredicate = (status: string) => boolean;

/** The run of break-check that names a scope: the unit of the ticket's run it is in, if any, when it made its first name, in ms, its process, and its own cgroup, if it can be read. */
export type ScopeNaming = Readonly<{ unit: string | undefined; since: number; pid: number; cgroup?: string }>;

/** A checkout with a change to check, and what was asked. */
export type Changed = Checkout & Readonly<{ options: Options }>;

/** One entry of a faults file. */
export type OwnFault = Readonly<{ name: string; path: string; old: string; new: string }>;

/** What checking a faults file has to know of the checkout. */
export type CheckoutFacts = Readonly<{
  /** The text of the file at `path` from the root, or why it cannot be a fault's. */
  read: (path: string) => Promise<Readonly<{ text: string }> | Readonly<{ why: string }>>;
  /** Whether `text` is a whole program in the language of `path`; true for a language that is not checked. */
  parses: (path: string, text: string) => Promise<boolean>;
}>;

/** What a finished command said of its tests: its exit code and the last of what it printed. */
export type CommandEnd = Readonly<{ code: number | null; output: string; hasRanLine: boolean }>;

/** What identifies the trial whose settled faults a later run may keep. */
export type JournalParts = Readonly<{
  root: string;
  tree: string;
  folder: string;
  command: readonly string[] | null;
  selector: string | null;
  reportName: string | null;
  links: readonly string[];
  memoryBytes: number;
}>;

export type Journal = Readonly<{
  /** The kept outcome of `fault`, or undefined. */
  outcomeOf: (fault: Fault) => Outcome | undefined;
  /** Keep what `tried` came to, when a later run may take it over. */
  keep: (tried: Tried) => void;
}>;

/** A destructured name with a default. */
export type NamedDefault = Readonly<{ name: ts.Identifier; initializer: ts.Expression }>;

export type SandboxProbe = () => Promise<boolean>;

/** What is done while a suite slot is held, to its exit code. */
export type SlotWork = () => Promise<number>;

/** One job of a run: the run's directory, the checkout, and whether a sandbox can be made. */
export type Isolated = Readonly<{ directory: string; root: string; job: number; isSandboxed: boolean; folder: string; linked: Linked }>;

/** What a copy is made with. */
export type CopyOptions = Readonly<{ linked: Linked; leftOut: string | null; folder: string }>;

/** Where the faults are tried, what stops them, and who is told of each as it settles. */
export type Trying = Readonly<{ directory: string; stop: AbortSignal; onSettled?: OnSettled; looked?: Looked | undefined; settledBefore?: number }>;

/** What the copies of a trial are looked at with: what reads them, and the tree of the first one, which a further copy must have too. */
export type Looked = Readonly<{ read: ReadCopy; tree: string }>;

/** What a trial in copies printed, and whether its command could not be used without a fault. */
export type Reported = Readonly<{ report: string; isBroken: boolean }>;

/** What was found, and what an earlier run settled of it. */
export type Asked = Readonly<{ found: Found; before: readonly Tried[] }>;

/** Where a copy's links are made from and to. */
export type Places = Readonly<{ root: string; realRoot: string; into: string }>;

/** A runner's setup, with which runner its run without a fault showed, and the part of the cores of the run under way. */
export type Seeing = RunnerSetup & Readonly<{ seen: Set<"unittest">; part: CopyPart }>;

/** Where one run goes: its scope, and the quota each unbroken run had, by its test files. */
export type Placed = Readonly<{ scope: string | null; unbrokenQuotas: Map<string, number>; kind: CopyKind }>;

/** The last of what a command printed, once it ended. */
export type KeptOutput = () => Promise<string>;

/** What is done with a run whose signal aborts before it ends. */
export type OnAbort = () => void;

/** A scoped command that ended, and what it printed. */
export type ScopedEnd = Readonly<{ ended: Ended; output: KeptOutput }>;

/** One line of a journal. */
export type JournalLine = Readonly<{ fault: string; outcome: Outcome }>;

/** Where the fault `entry` was found: at `start` of `source`. */
export type Placing = Readonly<{ source: string; start: number; facts: CheckoutFacts }>;

/** What is asked of `budget run`: room for `most` runs at once, each limited to `memoryBytes`. */
export type Wanted = Readonly<{ memoryBytes: number; most: number }>;

/** The faults of a trial that are still to be tried, and those an earlier run settled. */
export type Remaining = Readonly<{ before: readonly Tried[]; left: readonly Fault[]; journal: Journal }>;

/** A run that ended in a watched scope, and whether the host was too busy for its time limit. */
export type Watched = Readonly<{ end: LimitedEnd; isCrowded: boolean }>;

/** A run that ended, and what was made for it. */
export type Ran = Readonly<{ end: LimitedEnd; made: Made }>;

/** The faults of a checkout, and the paths `--link` named in it. */
export type Listed = Readonly<{ faults: readonly Fault[]; links: readonly string[] }>;

/** Why a path cannot be linked. */
export type Refused = Readonly<{ why: string }>;

/** The copies of a run under its `directory`, and what ends its runs. */
export type Copied = Readonly<{ directory: string; copies: readonly string[]; isolations: ReadonlyArray<readonly string[]>; held: Held; watch: ScopeWatch | undefined; signal: AbortSignal }>;

/** How a journal is opened: `isFresh` removes what it held. */
export type Opening = Readonly<{ isFresh: boolean }>;

/** How far a stopped run got, and whether its command has `--fresh`. */
export type StoppedAt = Readonly<{ done: number; total: number; isFresh: boolean }>;

/** What keeping the faults as they settle needs. */
export type Keeping = Readonly<{ journal: Journal; settled: Tried[]; stop: AbortSignal; say: (underWay?: number) => void }>;

export type OnSettled = (tried: Tried, underWay?: number) => void;

export type Append = (line: string) => void;

export type Kept = () => string;
