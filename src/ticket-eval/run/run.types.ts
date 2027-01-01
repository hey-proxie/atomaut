/**
 * Types of `atomaut eval run`: the host it reads, the sandbox, the two arms and one trial.
 */
import type { Git } from "../../run-eval/sandbox.types.ts";
import type { RunPlan } from "../plan.types.ts";
import type { ArmName, Revision, Trial } from "../results.types.ts";
import type { Scoring, TestRun } from "./scoring/scoring.types.ts";

/** What `run` reads and runs with, on a real host or a test's. */
export type RunHost = Readonly<{
  stateDir: string;
  /** `tickets.evalLive`, read again at each call: turning it off stops a run. */
  isLiveOn: () => boolean;
  /** `tickets.evalTokenCap`. */
  tokenCap: number;
  /** Where the history of a target repository's commit is read from: a checkout or a URL. */
  sourceOf: (repository: string, sha: string) => string;
  /** The atomaut checkout this command runs from, whose revisions and dependencies the arms use. */
  toolRoot: string;
  /** The program a live builder is. */
  claude: string;
  model: string;
  effort: string;
  env: Readonly<Record<string, string | undefined>>;
  now: () => number;
  /** The commands that plan and run single tests; a test's stand-ins here, else the tree's own rstest. */
  testing?: Testing;
}>;

/** The command that lists the test files a change reaches, the command that runs test files, and what of the host both read. */
export type Testing = Readonly<{ plan: readonly string[]; run: readonly string[]; readable: readonly string[] }>;

/** The words of `eval run`, as they were typed. */
export type Words = Readonly<{
  baseline?: string; candidate?: string; case?: string[]; set?: string; hypothesis?: string; plan?: string; repo?: string; out?: string; jobs?: string; fake?: string;
  live?: boolean; "max-usd"?: string; model?: string; effort?: string;
}>;

export type RunOptions = Readonly<{
  baseline: string;
  candidate: string;
  cases: readonly string[];
  set: "development" | "holdout" | null;
  hypothesis: string | null;
  plan: string;
  repo: string | null;
  out: string | null;
  jobs: number;
  /** The shell script a fake builder runs. */
  fake: string;
  isLive: boolean;
  maxUsd: number | null;
  model: string | null;
  effort: string | null;
}>;

/** One sandbox: the one folder it writes, what else it reads, and its whole environment. */
export type Wall = Readonly<{
  writable: string;
  readable: readonly string[];
  environment: Readonly<Record<string, string>>;
  cwd: string;
  network?: boolean;
}>;

/** The programs and folders of the host a sandbox is given to read, and the `PATH` that finds them. */
export type Toolchain = Readonly<{ readable: readonly string[]; path: readonly string[]; environment: Readonly<Record<string, string>> }>;

export type Launch = Readonly<{
  program: string;
  args: readonly string[];
  cwd: string;
  env: Readonly<Record<string, string | undefined>>;
  timeoutMs: number;
}>;

export type Ran = Readonly<{ status: number | null; isTimedOut: boolean; stdout: string; stderr: string }>;

/** Starts a program in a process group of its own, recorded before the program runs, and answers how it ended. */
export type Launcher = (launch: Launch) => Promise<Ran>;

export type ProcessGroup = Readonly<{ pgid: number; start: string | null }>;

/** What a run has on disk and running, so a later command can remove what a crashed one left. */
export type LiveRecord = Readonly<{ pid: number; start: string | null; folders: readonly string[]; groups: readonly ProcessGroup[] }>;

/** One version of atomaut under test: its checkout and brief writer, or why it cannot be driven. */
export type Arm = Readonly<{ revision: Revision } & ({ checkout: string; unusable: null } | { checkout: null; unusable: Readonly<{ outcome: "missing-revision" | "not-started"; reason: string }> })>;

/** What a case gives a run: everything of its `builder/`, and its held-out tests. */
export type CaseInput = Readonly<{
  key: string;
  split: "development" | "holdout";
  folder: string;
  title: string;
  description: string;
  repository: string | null;
  preWorkCommit: string | null;
  packageManager: string | null;
  check: string | null;
  trialMinutes: number;
  attachments: readonly string[];
  testsDiff: string;
  /** How the case is scored, or null when it was never calibrated. */
  scoring: Scoring | null;
}>;

/** A case made ready once for all its trials: the task tree, its one commit and the held-out tests. */
export type ReadyCase = Readonly<{ input: CaseInput; tree: string; commit: string; branch: string; heldOut: string; removed: readonly string[] }>;

export type CaseProblem = Readonly<{ outcome: "missing-revision" | "not-started"; reason: string }>;

export type Prepared = ReadyCase | CaseProblem;

/** What the builder of one trial did. */
export type Built = Readonly<{ end: "done" | "timeout" | "crashed"; reason: string | null; tokens: number | null; costUsd: number | null; output: string }>;

export type BuildAsk = Readonly<{ box: string; wall: Wall; timeoutMs: number; maxUsd: number | null }>;

export type Builder = (ask: BuildAsk) => Promise<Built>;

/** What every trial of a run shares. */
export type RunContext = Readonly<{
  work: string;
  logs: string;
  toolchain: Toolchain;
  git: Git;
  launch: Launcher;
  builder: Builder;
  host: RunHost;
}>;

export type TrialAsk = Readonly<{ ready: ReadyCase; arm: Extract<Arm, { checkout: string }>; armName: ArmName; trial: number; maxUsd: number | null }>;

/** What a trial's folder is laid out from: the task tree, its branch and its repository. */
export type Laid = Readonly<{ ready: Pick<ReadyCase, "tree" | "branch"> & { input: Pick<CaseInput, "repository"> } }>;

/** What a brief is written from: the ticket, its files and the checkout whose version writes it. */
export type Briefed = Readonly<{
  ready: Pick<ReadyCase, "tree" | "branch"> & { input: Pick<CaseInput, "repository" | "key" | "title" | "description" | "folder"> };
  arm: Readonly<{ checkout: string }>;
}>;

export type Job = Readonly<{ case: string; arm: ArmName; trial: number }>;

/** What a run has spent, and what it may still start. */
export type Spend = {
  /** The dollars a trial that starts now may spend, null when there is no dollar limit, or why none may start. */
  allot: () => { maxUsd: number | null } | { stop: string };
  /** Counts a trial that ended, against the dollars it was allotted. */
  settle: (maxUsd: number | null, trial: Pick<Trial, "tokens" | "costUsd">) => void;
};

export type SpendLimits = Readonly<{ maxUsd: number | null; tokenCap: number; jobs: number }>;

export type Planned = Readonly<{ options: RunOptions; plan: RunPlan; planText: string; cases: readonly CaseInput[]; baseline: Revision; candidate: Revision; repo: string }>;

/** The model and effort of every trial of a run. */
export type Pinned = Readonly<{ model: string; effort: string }>;

export type GroupRecorder = (group: ProcessGroup) => void;

/** Where a run's report goes, and what cancels the run. */
export type RunSignals = Readonly<{ write: (text: string) => void; cancelled: AbortSignal }>;

export type LivePlaces = Readonly<{ outside: string; temporary: string; cwd: string }>;

export type LiveAsk = Pinned & Readonly<{ ticketDir: string; maxUsd: number | null }>;

export type ArmCheckout = Readonly<{ repository: string; revision: Revision; folder: string; modules: string }>;

export type CaseChoice = Readonly<{ cases: readonly string[]; set: string | null }>;

/** Where a case is made ready: its work folder, and its task tree before anything is installed in it. */
export type CasePlaces = Readonly<{ tree: string; folder: string; context: RunContext }>;

/** Where a tree's dependencies are installed, and what starts the install. */
export type DependencyPlaces = Readonly<{ folder: string; tree: string; context: Pick<RunContext, "toolchain" | "launch"> }>;

export type HeldOutTests = Readonly<{ folder: string; removed: readonly string[] }>;

export type RunFolders = Readonly<{ runFolder: string; recordFolder: string }>;

export type OpenRun = Readonly<{ work: string; live: Readonly<{ add: GroupRecorder; close: () => void }> }>;

export type Running = Readonly<{ host: RunHost; runFolder: string; record: OpenRun; signals: RunSignals }>;

export type PreparedCases = (key: string) => Promise<Prepared>;

/** What each slot of a run takes its jobs from. */
export type Turn = Readonly<{
  jobs: Job[];
  trials: Trial[];
  arms: Readonly<Record<ArmName, Arm>>;
  ready: PreparedCases;
  spend: Spend;
  context: RunContext;
  running: Running;
  isLive: boolean;
  save: () => void;
}>;

/** What a termination signal calls. */
export type CancelHandler = () => void;

/** One check of a trial: its shell script, what the sandbox reads for it, and what starts it. */
export type CheckAsk = Readonly<{ script: string; readable: readonly string[]; context: RunContext }>;

/** A job that can be run: its case made ready, and its arm. */
export type Runnable = Readonly<{ ready: ReadyCase; arm: TrialAsk["arm"] }>;

export type TreeSource = Readonly<{ repository: string; sha: string; branch: string }>;

export type TaskBranch = Readonly<{ commit: string; branch: string }>;

/** What a program has printed so far. */
export type Output = { stdout: string; stderr: string };

/** Stops what waits on a program, and answers all of how it ended but its status. */
export type Closed = () => Omit<Ran, "status">;

export type Judged = Pick<Trial, "outcome" | "reason" | "checks">;

/** Which test files a run names, none for the whole suite, with how many workers, and what starts it. */
export type TestAsk = Readonly<{ files: readonly string[]; workers: number; context: RunContext }>;

export type TestOutcome = Readonly<{ run: TestRun | null; isTimedOut: boolean; output: string }>;

/** Whether the held-out side of a trial passed. */
export type Accepted = Readonly<{ isPassed: boolean; isTimedOut: boolean }>;

export type ScoredBy = Readonly<{ scoring: Scoring; context: RunContext }>;

/** What starts something that a signal may cancel, and answers its exit code. */
export type Cancellable = (cancelled: AbortSignal) => Promise<number>;

export type Box = Readonly<{ box: string; tree: string; ticket: string; wall: Wall }>;

/** What a builder left: its judgement, what it spent and whether it asked for a person. */
export type Worked = Readonly<{ judged: Judged; built: Built | null; interventions: number | null }>;

/** The part of a builder's outcome file a trial reads. */
export type OutcomeKind = Readonly<{ kind?: unknown }>;

export type Programs = { readable: Set<string>; path: Set<string>; hidden: readonly string[] };

