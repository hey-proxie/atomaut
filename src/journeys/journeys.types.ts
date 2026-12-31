/** One automated test that proves part of a journey: its file from the repository's root, and its full title as the runner reports it. */
export type CatalogueTest = Readonly<{ file: string; title: string }>;

/** One journey of the catalogue (`journeys/catalogue.json`). `fault` says what `--fault` breaks, on a journey that has a test reading it. */
export type Journey = Readonly<{
  id: string;
  title: string;
  prerequisites: readonly string[];
  actions: readonly string[];
  outcomes: readonly string[];
  tests: readonly CatalogueTest[];
  paths: readonly string[];
  gaps: readonly string[];
  fault?: string;
}>;

/** How one test ended, as the runner's JSON report has it. */
export type TestResult = Readonly<{ testPath: string; fullName: string; status: string; errors?: ReadonlyArray<Readonly<{ message: string }>> }>;

/** What a run of the test files answered: each test's result, or null with the end of the runner's output when it wrote no report. */
export type TestRun = Readonly<{ tests: readonly TestResult[] | null; output: string }>;

/** The revision and time a journey last passed at; `dirty` says the checkout had uncommitted changes then. */
export type Verification = Readonly<{ revision: string; dirty: boolean; at: string }>;

export type JourneyState = "failed" | "skipped" | "stale" | "unverified" | "passed";

/** What a run knows of one journey. `isRunNow` says its tests were run this time; `isFailing` that the last run of them failed. */
export type JourneyResult = Readonly<{
  id: string;
  state: JourneyState;
  reason: string;
  lastVerified: Verification | null;
  isRunNow: boolean;
  isFailing: boolean;
  isFaulted: boolean;
}>;

/** What `results.json` holds. */
export type Results = Readonly<{ revision: string; dirty: boolean; at: string; journeys: readonly JourneyResult[] }>;

/** Whether a path of `paths` changed since `revision`, in commits or in the checkout; true when that cannot be told. */
export type ChangedSince = (revision: string, paths: readonly string[]) => boolean;

/** What a journey's state is decided from: the run (null when its tests were not asked for), and what the earlier results held of it. */
export type Evidence = Readonly<{ run: TestRun | null; previous: JourneyResult | undefined; now: Verification; changedSince: ChangedSince; isFaulted: boolean }>;

/** What the command takes from the machine. */
export type JourneyHost = Readonly<{
  runTests: (files: readonly string[], fault: string | null) => TestRun;
  head: () => Readonly<{ revision: string; dirty: boolean }>;
  changedSince: ChangedSince;
  now: () => Date;
  read: (path: string) => string | null;
  write: (path: string, text: string) => void;
}>;

/** The command's options: the journeys to run (all when empty), the journey to break, and the folder the results go to. */
export type JourneyOptions = Readonly<{ only: readonly string[]; fault: string | null; out: string }>;

/** What a command run printed and the code it exits with. */
export type JourneyCommandResult = Readonly<{ stdout: string; stderr: string; code: 0 | 1 | 2 }>;
