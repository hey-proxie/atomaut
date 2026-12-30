import type { TestSelection } from "../rstest/index.types.ts";

/** What the last finished run knew: the content of every file of the tree, and the test files known to pass against it. */
export interface ReuseRecord {
  format: number;
  node: string;
  hashes: Record<string, string>;
  passed: string[];
}

/** What one run decided about reuse before it ran anything. */
export interface ReusePlan {
  /** The tests the selection holds that are skipped. */
  reused: string[];
  /** The tests the selection holds that run. */
  run: string[];
  /** Why nothing is reused, or null when reuse was possible. */
  reason: string | null;
  /** The content hash of every file as this run saw it, before any test ran. */
  hashes: Record<string, string>;
  /** The tests that passed against the last record and that nothing since reaches: what the next record keeps. */
  untouched: string[];
  node: string;
  /** False when the run leaves no record (CI is set). */
  writes: boolean;
}

/** Runs rstest on `files` (every test of the suite when there are none), asking it for its report at `summaryPath`. Answers its exit status, or null when it was killed. */
export type RstestRunner = (files: readonly string[], summaryPath: string) => number | null;

/** What is left to run once reuse has skipped what it may: nothing, the whole suite, or the named files. */
export type RunWork = { kind: "nothing" } | { kind: "suite" } | { kind: "files"; files: string[] };

/** What a run of the tests is given: the checkout, the selection, the reuse plan made for it, the runner that runs the files, and where a line about the run goes. */
export type ReuseRunInput = { root: string; selection: TestSelection; reuse: ReusePlan | undefined; run: RstestRunner; say: (line: string) => void };

/** A run that ended with `status`, the `files` it was asked for (none for the whole suite), and the report it was to write. */
export type HeldRun = { status: number | null; files: readonly string[]; summaryPath: string; say: (line: string) => void };

/** What a saved run is given: the checkout, the reuse plan it ran under, its exit status (null when it was killed) and the report's path. */
export type SaveRunInput = { root: string; reuse: ReusePlan; exitStatus: number | null; summaryPath: string };

/** What a run's report says: the test files that passed or had nothing to run, how many had any other status, and every file that has a result. */
export type ReportSummary = { passed: string[]; failed: number; reported: string[] };

/** The `files` of a run's JSON report, as it is read before it is checked. */
export type ReportFile = { files?: unknown };

/** One test file of a run's report: its path, and its status when it has one. */
export type ReportEntry = { testPath: string; status?: unknown };

/** The selection of the tests that were named, as opposed to the whole suite. */
export type SelectedTests = Extract<TestSelection, { kind: "selected" }>;
