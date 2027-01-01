/** The shapes of reading what a run of the tests said. */

/** The tests of one run, each named by its file and title. `skipped` has every test that neither passed nor failed, `unrun` those of them that are not a `todo`. */
export type Observed = Readonly<{ passed: ReadonlySet<string>; failed: ReadonlySet<string>; skipped: ReadonlySet<string>; unrun: ReadonlySet<string>; unnamed: number; ran: number; isAllSkipped: boolean; isUncounted: boolean }>;

/** The tests skipped in a run without a fault: those named, and how many more the output counted. `isUncounted` says its output could not be counted. */
export type Unrun = Readonly<{ names: readonly string[]; unnamed: number; isUncounted?: boolean }>;

/** `isSkipped` of a `passed` one says a test that passed without the fault was skipped with it; `already` has those skipped without it. */
export type Verdict =
  | Readonly<{ kind: "caught" }>
  | Readonly<{ kind: "passed"; isSkipped: boolean; already: Unrun }>
  | Readonly<{ kind: "blind"; isFailing: boolean; already: Unrun }>
  | Readonly<{ kind: "not-run"; why: string }>;

/** One count of a summary: `kind` begins `pass`, `fail` or `skip`. */
export type Count = Readonly<{ kind: string; count: number }>;

export type Counts = Readonly<{ passed: number; failed: number; skipped: number }>;

export type NamedTest = Readonly<{ testPath: string; fullName: string }>;

/** The skipped tests a command's output names, and how many more it counts. */
export type SkippedReading = Readonly<{ tests: ReadonlyArray<Readonly<{ testPath: string; fullName: string; status: string }>>; unnamed: number }>;

export type StatusPredicate = (status: string) => boolean;

/** What a finished command said of its tests: its exit code and the last of what it printed. */
export type CommandEnd = Readonly<{ code: number | null; output: string; hasRanLine: boolean }>;
