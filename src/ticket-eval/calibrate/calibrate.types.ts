/**
 * Types of `atomaut eval calibrate`: what is asked, a case on its way to a scoring, and the table that is published.
 */
import type { Box, ReadyCase, RunContext, RunHost, RunSignals } from "../run/run.types.ts";
import type { Proof, Scoring, SetAsideKind, TestId, TestRun } from "../run/scoring/scoring.types.ts";

export type CalibrateOptions = Readonly<{ cases: readonly string[]; jobs: number; isAgain: boolean; out: string | null }>;

/** The two trees a case is measured on: the merged solution and the untouched base. */
export type Trees<T> = Readonly<{ merged: T; base: T }>;

export type TreeName = keyof Trees<unknown>;

/** What the tests of one case are run on, once its plan is read. */
export type CasePlan = Readonly<{
  ready: ReadyCase;
  trees: Trees<Box>;
  method: Scoring["method"];
  isWholeSuite: boolean;
  /** The test files that are run, none for a whole suite. */
  files: readonly string[];
  /** The test files the merged work changed. */
  heldOutFiles: readonly string[];
  workers: number;
}>;

/** What every case of a calibration shares: `failures` are the cases that could not be measured, and why. */
export type Session = Readonly<{ context: RunContext; jobs: number; signals: RunSignals; failures: Map<string, string> }>;

export type Task<T> = () => Promise<T>;

export type TreeRun<T> = (name: TreeName) => Promise<T>;

export type Calibrating = Readonly<{ host: RunHost; signals: RunSignals }>;

export type CapturedPull = Readonly<{ number?: number }>;

export type SessionPlaces = Readonly<{ logs: string; signals: RunSignals }>;

/** A task waiting for room. */
export type Waiting = Readonly<{ weight: number; start: () => void }>;

/** What a measurement is given besides its case: the run's context, and whether its two trees run side by side. */
export type Measuring = Readonly<{ context: RunContext; isSideBySide: boolean }>;

/** The scoring of a case, without what every measurement records of itself. */
export type Finding = Omit<Scoring, "version" | "measuredAt" | "node">;

export type Sorted = Pick<Scoring, "targets" | "guards" | "setAside" | "cleanFiles">;

/** The runs a sorting is made from. A file in `heldOutFiles` of which the merged solution reports no test is set aside as a whole. */
export type Sorting = Trees<TestRun> & Readonly<{ heldOutFiles: readonly string[]; unsteady: ReadonlySet<string> }>;

/** What tells a set-aside test of the ticket from another: the test files the merged work changed, and each one's source before and after. */
export type TicketSources = Readonly<{
  heldOutFiles: readonly string[];
  names: TestRun;
  before: (file: string) => string | null;
  after: (file: string) => string | null;
}>;

export type LogFile = Readonly<{ name: string; text: string }>;

export type RunName = Readonly<{ name: TreeName; number: number }>;

export type ProofAsk = Readonly<{ plan: CasePlan; measuring: Measuring; first: Trees<TestRun>; second: Trees<TestRun>; unsteady: ReadonlySet<string> }>;

export type PlannedTests = Readonly<{ isWholeSuite: boolean; files: readonly string[] }>;

/** What the error line of a set-aside test names of the host. */
export type Need = "cgroup" | "suite-slots" | "herdr" | "not-named";

/** A set-aside test as it is published: without its error line, and with what that line names, when one was kept. */
export type Published = TestId & Readonly<{ kind: SetAsideKind; need?: Need }>;

/** One row of the published table. It holds nothing private: no output, path, host name or ticket text. */
export type Row = Readonly<{
  ticket: string;
  pullRequest: number | null;
  set: "development" | "holdout";
  scorable: boolean;
  reason: string | null;
  merged: Proof | null;
  base: Proof | null;
  targets: number;
  guards: number;
  setAside: readonly Published[];
}>;

export type Table = Readonly<{ version: 1; measuredAt: string | null; node: string | null; cases: number; scorable: number; setAside: number; rows: readonly Row[] }>;
