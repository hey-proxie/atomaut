import type ts from "typescript";
import type { UnitControl } from "../ticket-mode/jobserver/index.types.ts";

/** One run of changed lines: the new file's lines `from` to `to`, both counted, and the text the old file had in their place. */
export type Hunk = Readonly<{ from: number; to: number; removed: string }>;

/** A file the diff adds or changes, by its path in the checkout, with the lines that changed. `oldPath` is where it was, null for a new one. */
export type ChangedFile = Readonly<{ path: string; oldPath: string | null; hunks: readonly Hunk[] }>;

/** One small fault: replace `source.slice(start, end)` of `file` with `text`. `words` says what it does, and `line` where. */
export type Fault = Readonly<{ file: string; line: number; words: string; start: number; end: number; text: string; isData?: boolean }>;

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
export type Stop = "memory" | "time" | "host" | "deadline" | "paused";

/** How one run of the tests ended: null `stopped` when the command ended by itself, null `report` when it wrote none. */
export type RunEnd = Readonly<{ stopped: Stop | null; report: TestReport | null; wallMs: number }>;

/** One run of the tests: of `files`, in the copy of job `job`, with `fault` or without one. */
export type RunRequest = Readonly<{ job: number; files: readonly string[]; fault: Fault | null; timeLimitMs: number | null; bail: boolean }>;

export type Run = (request: RunRequest) => Promise<RunEnd>;

export type Clock = () => number;

/** What a fault came to. */
export type Outcome =
  | Readonly<{ kind: "caught" }>
  | Readonly<{ kind: "limit"; limit: "memory" | "time"; limitMs: number }>
  | Readonly<{ kind: "not-caught"; isSkipped: boolean }>
  | Readonly<{ kind: "partial"; ran: number; of: number; isSkipped: boolean }>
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
}>;

/** An unbroken run that can be compared with, or why there is none. */
export type Unbroken = Readonly<{ observed: Observed; wallMs: number }> | Readonly<{ why: string }>;

/** What the jobs of one trial share. */
export type SharedTrials = Trials & Readonly<{
  waiting: Waiting[];
  tried: Tried[];
  unbroken: Map<string, Promise<Unbroken>>;
  alreadyFailing: Set<string>;
  problems: Set<string>;
}>;

/** One fault under trial: `of` test files reach it, `ran` of them have passed with it, and `isSkipped` says one was skipped. */
export type Attempt = Readonly<{ fault: Fault; of: number; ran: number; isSkipped: boolean }>;

/** A fault, numbered `at`, with the batches of tests still to try it against. */
export type Waiting = Readonly<{ at: number; attempt: Attempt; batches: readonly string[][] }>;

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
}>;

/** The words of each kind of outcome, or null for one that gets no row. */
export type ResultWords = Readonly<{ [Kind in Outcome["kind"]]: (outcome: Extract<Outcome, { kind: Kind }>, memoryBytes: number) => string | null }>;

/** What one run is held to: `timeLimitMs` null for none. */
export type Limits = Readonly<{ memoryBytes: number; timeLimitMs: number | null }>;

export type LimitedRun = Limits & Readonly<{
  command: readonly string[];
  cwd: string;
  environment: NodeJS.ProcessEnv;
  /** The name of the systemd scope to run in, or null where none can be made. */
  scope: string | null;
  control: UnitControl;
  /** Aborts when the whole run's time ends, or break-check is stopped. */
  signal: AbortSignal;
}>;

/** A process of the host, with its resident memory. */
export type HostProcess = Readonly<{ pid: number; parent: number; bytes: number }>;

/** How a child process ended. */
export type Ended = Readonly<{ code: number | null; signal: NodeJS.Signals | null }>;

export type RunnerSetup = Readonly<{
  /** The run's own directory, for the reports and the list of scopes. */
  directory: string;
  /** One copy for each job. */
  copies: readonly string[];
  selection: Selection;
  memoryBytes: number;
  /** For each job, what its test commands are started through, which keeps them from acting on this host. */
  isolations: ReadonlyArray<readonly string[]>;
  /** The scope of the run numbered `count`, or null where no scope can be made. */
  scopeName: ScopeName | null;
  control: UnitControl;
  signal: AbortSignal;
}>;

export type ScopeName = (count: number) => string;

/** A file that holds `text` while something runs, and `original` afterwards. */
export type Rewritten = Readonly<{ path: string; text: string; original: string }>;

/** How the part of break-check that `budget run` starts went. */
export type Granted =
  | Readonly<{ kind: "ran"; code: number }>
  | Readonly<{ kind: "busy" }>
  | Readonly<{ kind: "refused" }>;

export type Options = Readonly<{ base: string; selector: string | null; minutes: number; memoryBytes: number }>;

/** A checkout with something to try. */
export type Found = Readonly<{ root: string; selector: string; options: Options; faults: readonly Fault[] }>;

/** What the faults are tried from, `jobs` at a time. `since` is when the whole run's time started. */
export type Plan = Found & Readonly<{ jobs: number; since: number }>;

export type CanScope = (properties: readonly string[]) => Promise<boolean>;

export type Say = (text: string) => void;

export type BreakCheckDependencies = Readonly<{
  cwd: string;
  environment: NodeJS.ProcessEnv;
  print: Say;
  complain: Say;
  /** Whether a scope of its own can be made here with these properties. */
  canScope: CanScope;
  control: UnitControl;
  /** Whether a sandbox can be made here for the runs of the tests. */
  canSandbox: SandboxProbe;
}>;

/** A checkout, and the commit its change is measured from. */
export type Checkout = Readonly<{ root: string; since: string }>;

/** The copies' faults and what they are tried with. */
export type CopyTrial = Readonly<{ dependencies: BreakCheckDependencies; plan: Plan; selection: Selection; scopeName: ScopeName | null; isSandboxed: boolean }>;

export type RunInCopy = () => Promise<RunEnd>;

/** The scope of one run, where one can be made, and where its report is written. */
export type Made = Readonly<{ scope: string | null; report: string }>;

/** A look, now and then, for whether the host was too busy to give a share. */
export type ShareWait = Readonly<{ look: NodeJS.Timeout; isBusy: () => boolean }>;

/** Whether a test is skipped that would have said whether a fault is caught. */
export type Skipping = Readonly<{ isSkipped: boolean }>;

export type ResultOf = (outcome: Outcome, memoryBytes: number) => string | null;

export type StatusPredicate = (status: string) => boolean;

/** The run of break-check that names a scope: the unit of the ticket's run it is in, if any, when it made its first name, in ms, and its process. */
export type ScopeNaming = Readonly<{ unit: string | undefined; since: number; pid: number }>;

/** A checkout with a change to check, and what was asked. */
export type Changed = Checkout & Readonly<{ options: Options }>;

/** A destructured name with a default. */
export type NamedDefault = Readonly<{ name: ts.Identifier; initializer: ts.Expression }>;

/** What was seen of the part under `budget run`: how it exited, whether it was told to stop, given up on, or had its share. */
export type Waited = Readonly<{ code: number; isStopped: boolean; isBusy: boolean; isGranted: boolean }>;

export type SandboxProbe = () => Promise<boolean>;

/** One job of a run: the run's directory, the checkout, and whether a sandbox can be made. */
export type Isolated = Readonly<{ directory: string; root: string; job: number; isSandboxed: boolean }>;
