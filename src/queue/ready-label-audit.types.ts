import type { AuditScope } from "../ready-label-audit/tracker-walk/audit-scope.types.ts";

/** One audit check: its label, and the function that runs it and returns its finding count. */
export type AuditCheck = [string, () => number];

/** The outcome of an audit run: the findings, the checks that refused or could not run, the checks skipped for a keyed tracker, and how many were asked. */
export type AuditResult = { findings: number; refused: string[]; notRun: string[]; skipped: string[]; total: number; };

/** The checks that did not answer, split by the kind of gap. */
export type CheckGaps = { refused: string[]; notRun: string[]; };

/** The partial-audit summary: the checks that did not answer, and how many checks were asked in all. */
export type PartialAudit = CheckGaps & { total: number; };

/** A line of `for-each-ref`: the branch name and its commit time, with the row numbers to look for and the current time. */
export type BranchAgeLine = { line: string; now: number; numbers: number[]; };

/** A repository or tracker entry from the project's declaration: its key and its repository. */
export type KeyedRepository = { key: string; repo: string; };

/** The trackers and code repositories the project declares. */
export type TrackerDeclaration = { tracker: readonly KeyedRepository[]; code: readonly KeyedRepository[]; };

/** One run of the audit across the trackers: the tracker's place in the run, and the shared state. */
export type AuditTrackerInput = {
  position: number; scope: AuditScope; several: boolean; checks: AuditCheck[]; result: AuditResult;
};

/** One check of one tracker: where it runs, and the list its failure joins. */
export type AuditCheckInput = {
  what: string; check: () => number; index: number; scope: AuditScope; suffix: string; result: AuditResult;
};

/** A skipped check: its label with its tracker, the reason it is not run, and the run's outcome. */
export type SkippedCheckInput = { label: string; reason: string; result: AuditResult; };

/** A check to run, with the lists its failure joins. */
export type RunCheckInput = { what: string; check: () => number; refused: string[]; notRun?: string[]; };

/** A failed check: its label and the error's message, with the lists it joins. */
export type FailedCheck = { what: string; message: string; } & CheckGaps;

/** The failed check that is the named credential gap: its label, its message, and the list it joins. */
export type CredentialGapInput = { what: string; message: string; notRun: string[]; };

/** The failed check that is an unexplained refusal: its label, its message, and the list it joins. */
export type RefusalInput = { what: string; message: string; refused: string[]; };

/** A command runner: runs a program with its arguments, and returns its output. */
export type CommandRunner = (command: string, commandArguments: string[]) => string;

/** The options of an audit run: the checks to run, `CHECKS` by default. */
export type AuditOptions = { checks?: AuditCheck[]; };

/** One repository the audit test holds: its open rows, and whether its reads are refused. */
export type FixtureRepository = { open: { number: number; title: string; labels: string[]; }[]; fail?: boolean; };

/** A row the audit test holds as a ready row: its number, title, body (undefined when there is none) and labels. */
export type FixtureRow = { number: number; title: string; body: string | undefined; labels: string[] };

/** The body a test runs while it captures output, and what the body returned. */
export type CapturedBody<T> = () => T;
