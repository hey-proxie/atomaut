/** The shapes of reading what a run of the tests said. */

/** The tests of one run, each named by its file and title. */
export type Observed = Readonly<{ passed: ReadonlySet<string>; failed: ReadonlySet<string>; skipped: ReadonlySet<string>; ran: number }>;

export type Verdict =
  | Readonly<{ kind: "caught" }>
  | Readonly<{ kind: "passed"; isSkipped: boolean }>
  | Readonly<{ kind: "blind"; isSkipped: boolean }>
  | Readonly<{ kind: "not-run"; why: string }>;

export type StatusPredicate = (status: string) => boolean;

/** What a finished command said of its tests: its exit code and the last of what it printed. */
export type CommandEnd = Readonly<{ code: number | null; output: string; hasRanLine: boolean }>;
