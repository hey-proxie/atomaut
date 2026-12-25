import type { resolveAcceptanceSource } from "../specs/acceptance-file.ts";
import type { AcceptanceSource } from "../specs/acceptance-file.types.ts";
import type { JobCapabilities, Section } from "./command-classes-and-declarations/result-and-capability.types.ts";
import type { DiffReading } from "./acceptance-report-and-closure/mutation-measured-and-first-flow-records.types.ts";

/** A command's verdict as a report prints it: whether it passes, and the lines it prints. */
export type SectionReport = { ok: boolean; lines: string[]; };

/** Runs one command and returns its exit code. It is never asked to interpret the command. */
export type CommandRunner = (command: string) => number;

/** The seams a body's acceptance and refutation read: whether a token is an executable, and the job's capabilities. */
export type ReportDependencies = { commandExists?: (token: string) => boolean; capabilities?: JobCapabilities; };

/** A row a `Closes` declaration names, with the repository it lives in: null for a bare `#N`, which is the pull request's own. */
export type ClosedRow = { repo: string | null; number: number; };

/** Reads the labels of a row, or throws when the read is refused. */
export type RowLabelReader = (row: ClosedRow) => string[];

/** The fields of a body's report input that a body check reads: the body, the commands run, and the diff. */
export type BodyReportInput = { body: string, run: CommandRunner, diff: DiffReading, rowLabels?: RowLabelReader,
  /** ADR 0044: where the `Acceptance:` family is read from. Absent, it is resolved from `diff.added` and `readFile`, so no caller has to. */
  acceptance?: AcceptanceSource, readFile?: (path: string) => string,
  /** The pull request's author (`PR_AUTHOR`), handed to the acceptance reader and used for nothing yet (agent-org#666). Absent when unknown, never `""`. */
  author?: string,
  /** The reader `acceptanceSourceOf` calls. A seam, so a test can see WHAT it was handed (the reader ignores `author`, so no verdict shows it). */
  resolveSource?: typeof resolveAcceptanceSource };

/** The checkout a pull request is read at, and any field of the report input laid over the input built from it. */
export type ThisPullRequestOptions = Partial<BodyReportInput> & { cwd?: string; };

/** A named body check: the report it runs over a body's input. */
export type BodyReport = { name: string, report: (input: BodyReportInput) => { ok: boolean, lines: string[] } };

/** The options of a section's run: its prefix, what passes, the seams, and the body's declarations. */
export type SectionRunOptions = {
  prefix: "ACCEPTANCE" | "REFUTATION"; isPass: (code: number) => boolean;
  commandExists?: (token: string) => boolean; capabilities?: JobCapabilities;
  handRun?: string | null; handRunEvidence?: string | null;
};

/** The options of one line's run: the same as a section's, without the evidence the section reads. */
export type LineRunOptions = {
  prefix: "ACCEPTANCE" | "REFUTATION"; isPass: (code: number) => boolean;
  commandExists?: (token: string) => boolean; capabilities?: JobCapabilities;
  handRun?: string | null;
};

/** What one command's run reports: its line, whether it ran, whether it was a declared hand-run, and whether it passes. */
export type CommandResult = { line: string; ok: boolean; executed: boolean; handRun?: boolean; };

/** The options of a hand-run report: the section it belongs to, and the pasted evidence, if any. */
export type HandRunReportOptions = { prefix: "ACCEPTANCE" | "REFUTATION"; handRunEvidence?: string | null; };

/** A section that is missing or duplicated, as the section reader returns it. */
export type MissingOrDuplicateSection = Extract<Section, { kind: "missing" | "duplicate" }>;

/** Every occurrence of a duplicated section: where each one sits, and its raw text. */
export type SectionOccurrences = { occurrences: { line: number; text: string; }[]; };
