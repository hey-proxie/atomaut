import type { resolveAcceptanceSource } from "../specs/acceptance-file.ts";
import type { AcceptanceSource } from "../specs/acceptance-file.types.ts";
import type { DiffReading } from "./acceptance-report-and-closure/mutation-measured-and-first-flow-records.types.ts";

/** A command's verdict as a report prints it: whether it passes, and the lines it prints. */
export type SectionReport = { ok: boolean; lines: string[]; };

/** Runs one command and returns its exit code. It is never asked to interpret the command. */
export type CommandRunner = (command: string) => number;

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

/** A named body check: the report it runs over a body's input. */
export type BodyReport = { name: string, report: (input: BodyReportInput) => { ok: boolean, lines: string[] } };
