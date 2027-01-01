/**
 * Types of how one case is scored: what `eval calibrate` measures and writes to `held-out/scoring.json`, and what a trial is judged by.
 */

/** One test of a file, by the names of its groups and itself. A `title` of "" stands for a whole file that reported no test. */
export type TestId = Readonly<{ file: string; title: string }>;

/** What an error line names of the host, of the things a set-aside test is grouped by. */
export type Need = "cgroup" | "suite-slots" | "herdr";

/** Why a test is not used: it did not pass on the merged solution, it was skipped there, or its result changed between two runs. */
export type SetAsideKind = "failed" | "skipped" | "unsteady";

/** `error` is the first line of the error it set aside with, where it had one (`error-line.ts`). It is kept with the case and not published. */
export type SetAside = TestId & Readonly<{ kind: SetAsideKind; error?: string }>;

export type TestStatus = "passed" | "failed" | "skipped";

/** A test of one run. `name` is its own title, as its source spells it. */
export type TestResult = TestId & Readonly<{ name: string; status: TestStatus; error?: string }>;

/** The tests of one run, by `keyOf`, and under a `title` of "" each file as a whole. */
export type TestRun = ReadonlyMap<string, TestResult>;

/** A test as rstest's JSON report lists it. */
export type Reported = Readonly<{ testPath?: unknown; fullName?: unknown; name?: unknown; status?: unknown; errors?: unknown }>;

export type ReportedError = Readonly<{ message?: unknown }>;

export type ReportFile = Readonly<{ tests?: unknown; files?: unknown; unhandledErrors?: unknown }>;

export type ReportedFile = Readonly<{ testPath?: unknown; status?: unknown; errors?: unknown }>;

/**
 * What a trial's run must show: every target and guard passed, and so did every clean file. A clean file is one that passed as a whole on the merged solution, so a hook that fails after its
 * tests passed fails it. The file "" stands for the run itself, which passes when it has no error outside a test.
 */
export type Expected = Readonly<{ targets: readonly TestId[]; guards: readonly TestId[]; cleanFiles: readonly string[] }>;

export type Proof = "passed" | "failed";

export type Scoring = Expected & Readonly<{
  version: 1;
  measuredAt: string;
  node: string;
  /** `tests` judges single tests. `recipe` is for a repository with no rstest config: the whole check recipe decides, as it does for a case never calibrated. */
  method: "tests" | "recipe";
  /** Why the case is not scorable, or null when it is. */
  reason: string | null;
  /** Whether the run is the whole suite, which is then started with no file named. */
  isWholeSuite: boolean;
  workers: number;
  testFiles: readonly string[];
  setAside: readonly SetAside[];
  /** What the merged solution and the untouched base scored when the scoring was proved, null where no proof was run. */
  proof: Readonly<{ merged: Proof | null; base: Proof | null }>;
}>;

/** A runner config module, as it is imported. */
export type LoadedSuite = Readonly<{ default: object }>;
