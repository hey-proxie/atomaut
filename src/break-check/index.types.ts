/** What every part of a break check speaks of: the fault, a run of the tests, how that run ended and what the fault came to. What one part alone speaks of is in its own `.types.ts`, or under `index/`. */

import type { Unrun } from "./index/verdict.types.ts";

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

/** The part of rstest's JSON report that is read. The rest is said only of a command judged by its exit code: tests it counts as skipped and does not name, that every test was skipped, and that its output cannot be counted. */
export type TestReport = Readonly<{ tests?: ReadonlyArray<Readonly<{ testPath: string; fullName: string; status: string }>>; unnamedSkipped?: number; isAllSkipped?: boolean; isUncounted?: boolean }>;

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
  | Readonly<{ kind: "not-caught"; isSkipped: boolean; already: Unrun }>
  | Readonly<{ kind: "partial"; ran: number; of: number; isSkipped: boolean; unverdicted: number; already: Unrun }>
  | Readonly<{ kind: "no-test" }>
  | Readonly<{ kind: "not-run"; why: string }>;

export type Tried = Readonly<{ fault: Fault; outcome: Outcome }>;

export type Say = (text: string) => void;

export type OnSettled = (tried: Tried, underWay?: number) => void;
