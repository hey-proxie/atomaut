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

/** The runner's JSON report, as far as it is read: each test, each file (which also fails on a hook or an error outside its tests) and what no file owns. */
export type TestReport = Readonly<{
  tests: readonly TestResult[];
  files: ReadonlyArray<Readonly<{ testPath: string; status: string }>>;
  unhandledErrors: ReadonlyArray<Readonly<{ message: string }>>;
  /** Test files that were not run, and why: their journeys are skipped or failed with that reason. */
  unrun?: Readonly<Record<string, RunVerdict>>;
}>;

/** What a report says of one test file or of one of its tests. */
export type Pathed = Readonly<{ testPath: string }>;

/** What the machine has for the UI's tests, and how it builds and runs them. `build` answers why it could not, or null. `run` takes files named from `ui/`. */
export type UiMachine = Readonly<{
  isInstalled: boolean;
  hasChromium: boolean;
  build: () => string | null;
  run: (files: readonly string[]) => TestRun;
}>;

/** What a run of the test files answered: the report, or null with the end of the runner's output when it wrote none. */
export type TestRun = Readonly<{ report: TestReport | null; output: string }>;

export type CheckoutState = Readonly<{ revision: string; dirty: boolean }>;

/** The revision, time and tests a journey last passed with; `dirty` says the checkout had uncommitted changes then. */
export type Verification = CheckoutState & Readonly<{ at: string; tests: readonly string[] }>;

export type JourneyState = "failed" | "skipped" | "stale" | "unverified" | "passed";

/** How a journey's tests ended when they last ran. */
export type Outcome = "passed" | "failed" | "skipped";

export type Verdict = Readonly<{ state: JourneyState; reason: string }>;

/** The verdict of tests that were just run, which can be neither stale nor unverified. */
export type RunVerdict = Readonly<{ state: Outcome; reason: string }>;

/** What a run knows of one journey. `lastRun` leaves out a run with a deliberate fault; `isRunNow` says its tests were run this time. */
export type JourneyResult = Verdict & Readonly<{
  id: string;
  lastVerified: Verification | null;
  lastRun: Outcome | null;
  isRunNow: boolean;
  isFaulted: boolean;
}>;

/** What `results.json` holds. */
export type Results = CheckoutState & Readonly<{ at: string; journeys: readonly JourneyResult[] }>;

/** Whether a path of `paths` changed since `revision`, in commits or in the checkout; true when that cannot be told. */
export type ChangedSince = (revision: string, paths: readonly string[]) => boolean;

/** What a journey's state is decided from: the run (null when its tests were not asked for), and what the earlier results held of it. */
export type Evidence = Readonly<{
  run: TestRun | null;
  previous: JourneyResult | undefined;
  now: CheckoutState & Readonly<{ at: string }>;
  changedSince: ChangedSince;
  isFaulted: boolean;
}>;

/** What the command takes from the machine. */
export type JourneyHost = Readonly<{
  runTests: (files: readonly string[], fault: string | null) => TestRun;
  head: () => CheckoutState;
  changedSince: ChangedSince;
  now: () => Date;
  read: (path: string) => string | null;
  write: (path: string, text: string) => void;
  /** The folder the results go to without `--out`. */
  defaultOut: string;
}>;

/** The command's options: the journeys to run (all when empty), the journey to break, and the folder the results go to. */
export type JourneyOptions = Readonly<{ only: readonly string[]; fault: string | null; out: string }>;

/** What a command run printed and the code it exits with. */
export type JourneyCommandResult = Readonly<{ stdout: string; stderr: string; code: 0 | 1 | 2 }>;

/** The earlier results by journey, and why they were not read. */
export type Earlier = Readonly<{ byId: ReadonlyMap<string, JourneyResult>; problem: string }>;

/** What a command's results are made with: the machine and the earlier results. */
export type ResultSources = Readonly<{ host: JourneyHost; earlier: Earlier }>;

/** One run of the runner: where its report goes, and the journey to break. */
export type RunnerAsk = Readonly<{ reportPath: string; fault: string | null }>;

/** A checkout the journeys run in, and where its Chromium is looked for. */
export type Checkout = Readonly<{ root: string; chromiumPath: string }>;

/** Where a runner runs: its checkout or package folder, and the config it is given. */
export type Runner = Readonly<{ cwd: string; config: string }>;

/** The catalogue file. */
export type Catalogue = Readonly<{ journeys: readonly Journey[] }>;
