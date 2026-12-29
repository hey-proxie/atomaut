/** A report the project declares: the script path inside its checkout, and the arguments it always takes. */
export type Declared = { script: string; args: string[] };

/** What one report run returned: the child's exit code (`null` when it did not exit), and the one line that says how it ended. */
export type ReportOutcome = { code: number | null; line: string };

/** Why a declaration cannot be used, as the declaration reader says it. */
export type DeclarationRefusal = { refusal: string };

/** The result of one report run: it ran and ended with its outcome, or it did not run for a stated reason. */
export type OutsideReportsResult =
  | { ran: false; why: "off" | "unknown-report" | "undeclared" | "wrong-place" | "declaration-unusable" | "script-missing"; detail?: string }
  | { ran: true; code: number | null; line: string };

/** Where a report may run and why it is refused elsewhere. */
export type ReportRule = { where: "runner" | "host"; why: string };

/** The reads and the child runner that one report run uses. */
export type OutsideReportsDependencies = {
  switches: Readonly<Record<string, boolean | undefined>>;
  /** True under GitHub Actions: the one fact `where: "host"` is refused on. */
  onRunner: boolean;
  /** The text of the project's `.agent-org/project.json`, or `null` when it cannot be read. */
  declaration: () => string | null;
  scriptExists: (script: string) => boolean;
  run: (declared: Declared, extra: string[]) => ReportOutcome;
  say: SayLine;
};

/** A run of a declared report as the test's rig records it: the script, its declared arguments and the caller's extra ones. */
export type RanRecord = { script: string; args: string[]; extra: string[] };

/** One step of the org-reports workflow, with the parts the test checks. */
export type WorkflowStep = { uses?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown> };

/** One entry of a workflow's schedule, which names its cron expression. */
export type ScheduleEntry = { cron: string };

/** Writes one line of diagnostic output. */
export type SayLine = (line: string) => void;

/** The project declaration's parsed text, as far as a report is read from it. */
export type ReportsDeclaration = { units?: { reports?: Record<string, { script?: unknown; args?: unknown } | undefined> } };
