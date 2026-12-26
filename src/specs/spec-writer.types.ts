/** A spec the writer drafts: the spec block, the test files it adds, the command that runs them, and what the run cost in US dollars. */
export type SpecDraft = { spec: string; testFiles: string[]; run: string; costUsd?: number };

/** What one run of the row's tests gave: the exit code, which is null when there is none, and the output. */
export type TestRun = { exitCode: number | null; output: string };

/** What the run of the tests on main proves: failing (its output becomes `errors:`), refused, or not readable. */
export type Proof =
  | { status: "failing"; errors: string }
  | { status: "refused"; reason: string }
  | { status: "cannot-ask"; reason: string };

/** How one run of the spec writer ends. */
export type SpecResult =
  | { status: "promoted"; errors: string; overBudget: boolean }
  | { status: "refused"; reason: string }
  | { status: "skipped"; reason: string }
  | { status: "cannot-ask"; reason: string };

/** The row a spec is promoted with: its number, its spec block, and the failing output the proof kept as `errors:`. */
export type PromotedSpec = { row: number; spec: string; errors: string };

/** The effects and the row one run is given: its number, intent and checkout, whether it is enabled, and the steps it makes. */
export type WriteSpecInput = {
  row: number;
  intent: string;
  checkout: string;
  enabled: boolean;
  generate: (prompt: string, intent: string) => SpecDraft | Promise<SpecDraft>;
  runOnMain: (command: string) => TestRun | Promise<TestRun>;
  commitTests: (files: string[]) => void | Promise<void>;
  promote: (spec: PromotedSpec) => void | Promise<void>;
  refuse: (reason: string) => void | Promise<void>;
};

/** The prompt file's text, or the reason there is none. */
export type PromptReading = { ok: true; prompt: string } | { ok: false; reason: string };

/** The options of the test harness: the flag, what the run of the tests reads, the prompt file's text, or `noPromptFile` for a checkout with none. */
export type HarnessOptions = { flag?: boolean; reading?: TestRun; prompt?: string; noPromptFile?: true };

/** The refusal of a prompt reading: the reason the prompt was not read. */
export type PromptRefusal = Extract<PromptReading, { ok: false }>;

/** A proof that the tests pass on main, which is refused. */
export type ProofRefused = Extract<Proof, { status: "refused" }>;

/** A proof that the tests fail on main, with the output the errors carry. */
export type ProofFailing = Extract<Proof, { status: "failing" }>;
