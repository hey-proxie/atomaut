/**
 * The body checks CI runs on a pull request, in their order, and the input they are handed: its body, diff, author, rows' labels and where its acceptance text
 * comes from. Each check is in `acceptance-report-and-closure/`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { defectClassReport } from "../failures/defect-class-line.ts";
import { resolveAcceptanceSource, sectionsTextOf, sourceLine } from "../specs/acceptance-file.ts";
import type { AcceptanceSource } from "../specs/acceptance-file.types.ts";
import type { BodyReport, BodyReportInput, ClosedRow, RowLabelReader, SectionReport } from "./acceptance-report-and-closure.types.ts";
import { acceptanceTextReport } from "./acceptance-report-and-closure/acceptance-text-report.ts";
import { ciClosesReport, extractClosesDeclaration } from "./acceptance-report-and-closure/closes-declaration-reading.ts";
import { firstMergeFlowReport, measuredSectionReport, mutationRecordReport } from "./acceptance-report-and-closure/mutation-measured-and-first-flow-records.ts";
import type { RecordVerdict } from "./acceptance-report-and-closure/mutation-measured-and-first-flow-records.types.ts";
import { changedFilesOfThisPullRequest } from "./acceptance-report-and-closure/pull-request-changed-files.ts";
import type { ClosesListDeclaration, ClosesReference } from "./command-classes-and-declarations.ts";
import { runAcceptanceCommand } from "./suite-and-checkout-commands/acceptance-command-runner.ts";

export type { BodyReport, BodyReportInput } from "./acceptance-report-and-closure.types.ts";
export { ciClosesReport, closesDeclarationReport, extractClosesDeclaration } from "./acceptance-report-and-closure/closes-declaration-reading.ts";
export type { DiffReading } from "./acceptance-report-and-closure/mutation-measured-and-first-flow-records.types.ts";

function acceptanceBodyReport(input: BodyReportInput): SectionReport {
  const source = acceptanceSourceOf(input);
  const named = sourceLine(source);
  const text = sectionsTextOf(source);
  if (text === null) return { ok: false, lines: [`ACCEPTANCE: DUPLICATE -- ${named}; a pull request adds ONE acceptance file`] };
  return acceptanceTextReport(named, text, input.run);
}

/**
 * `rowLabels` is the caller's reader of a row's labels (#4123); it throws when the read is refused and is absent where the caller cannot ask, which `defect-class-line.ts` prints as NOT CHECKED
 */
/**
 * `main` and `pr-open.ts`'s `checkBody` both iterate this one list, so a new body check reaches `pr:open` and `pr:edit` with no second edit. The order is the order CI prints them in, and `acceptance` is first because it is the one that runs something.
 * The acceptance report refuses a file that is a duplicate, and refuses a primary-checkout `cd` before it runs, since running it would read the primary checkout on the host. It also refuses a `tsx` line before it runs, since `pr:open` and CI run the line and cannot load `tsx` there.
 */
export const CI_BODY_REPORTS: BodyReport[] = [
  { name: "acceptance", report: acceptanceBodyReport },
  { name: "closes", report: ({ body }) => oneLine(ciClosesReport(body)) },
  { name: "class", report: ({ body, rowLabels }) => oneLine(defectClassReport({ body, rows: closedRowsOf(body), rowLabels })) },
  { name: "mutation", report: (input) => mutationReport(input) },
  { name: "measured", report: ({ body }) => oneLine(measuredSectionReport(body)) },
  { name: "first-flow", report: ({ body, diff }) => oneLine(firstMergeFlowReport({ body, diff })) },
];

/**
 * The same, for a caller that holds only the body: the public entry for the workflow's own reads of the sections (`hasFullHistoryDeclaration`), which must come from the same text the commands do. Reads the checkout at `cwd`.
 * @param body the pull request's body text
 * @param cwd the checkout the diff and the files are read from
 * @param author the pull request's author, when known: Dependabot's own pull requests need no acceptance file
 */
export function acceptanceSourceOfThisPullRequest(body: string, cwd: string = process.cwd(), author?: string): AcceptanceSource {
  return acceptanceSourceOf(thisPullRequestInput(body, cwd, { author }));
}

/**
 * The source the `Acceptance:` family is read from, resolved once per input. It is the file the pull request adds under `.acceptance/` when it adds one, else the body. A caller that resolved it already (`checkBody` does, to leak-check the file's text) hands it in.
 * @param given the report input the source is resolved for
 * @param given.body the pull request's body text
 * @param given.diff the diff reading, which says which files the pull request adds
 * @param given.acceptance the source when a caller has resolved it already
 * @param given.readFile reads a file of the checkout
 * @param given.author the pull request's author, when known
 * @param given.resolveSource the reader the source is resolved with
 */
export function acceptanceSourceOf({ body, diff, acceptance, readFile = (path) => readFileSync(path, "utf8"), author, resolveSource = resolveAcceptanceSource }: BodyReportInput): AcceptanceSource {
  if (acceptance !== undefined) return acceptance;
  return resolveSource({ body, added: diff.ok ? (diff.added ?? []) : undefined, read: readFile, author });
}

/**
 * The input a report run over this pull request is handed: its diff and files read from the checkout at `cwd`, with `given` laid over it.
 * @param body the pull request's body text
 * @param cwd the checkout the diff and the files are read from
 * @param given the pull request's author, when known, and any other field laid over the input built from the checkout
 */
export function thisPullRequestInput(body: string, cwd: string, given: Partial<BodyReportInput> = {}): BodyReportInput {
  return { body, run: () => 0, diff: changedFilesOfThisPullRequest(cwd), readFile: (path) => readFileSync(join(cwd, path), "utf8"), ...given };
}

/**
 * What the CLI entry hands the reports: the body from `PR_BODY` and the author from `PR_AUTHOR` (`pullRequestAuthorFromEnvironment`), the rest from `environment` and the
 * checkout at `cwd`. `main` is this and a print, so a test reads the whole wiring without spawning it.
 */
export function ciInputOf(environment: NodeJS.ProcessEnv, cwd: string = process.cwd()): BodyReportInput {
  return thisPullRequestInput(environment.PR_BODY ?? "", cwd, { author: pullRequestAuthorFromEnvironment(environment), run: runForReal, rowLabels: rowLabelsFromEnvironment(environment) });
}

/**
 * Runs a command for real, in the worktree, via a shell. The commands are arbitrary shell strings out of a PR body, so the trust boundary is contained by `pull_request`'s read-only token and fork checkout rather than by refusing shell syntax.
 * @param command the command line from the PR body
 */
function runForReal(command: string): number {
  return runAcceptanceCommand(command);
}

/**
 * The pull request's author, from `PR_AUTHOR` alone: one opaque string from the environment, never argv and never read from the body, a label or a branch name, which the author controls. Unset or empty is `undefined`, so "no author given" and "an author" are never one value.
 * @param environment the process environment
 */
export function pullRequestAuthorFromEnvironment(environment: NodeJS.ProcessEnv): string | undefined {
  return environment.PR_AUTHOR || undefined;
}

/**
 * The rows the body's `Closes` names: none for `Closes: none`, missing or malformed, since the `closes` report refuses those itself.
 * @param body the pull request's body text
 */
function closedRowsOf(body: string): ClosedRow[] {
  const declaration = extractClosesDeclaration(body);
  return declaration.kind === "closes" ? closesReferences(declaration) : [];
}

/**
 * Every row a `closes` declaration names, with the repository each lives in: `repo` is null for a bare `#N`, which is the pull request's own repository. A declaration that never named a repository has no `references`, so they are built from `numbers`.
 * @param declaration the `closes` declaration
 * @param declaration.kind always `closes` here
 * @param declaration.numbers the bare row numbers the declaration names
 * @param declaration.references the rows with their repositories, when a repository was named
 */
export function closesReferences(declaration: ClosesListDeclaration): ClosesReference[] {
  return declaration.references ?? declaration.numbers.map((number) => ({ repo: null, number }));
}

/**
 * The labels are the ones the CI acceptance step is given, not ones it fetches: that step runs the author's own command and has no `GH_TOKEN`, so it cannot ask GitHub. With none set there is no reader, and the class report says NOT CHECKED rather than pass.
 * A row the map does not name throws, so a half-filled map is unknown for that row and not "no defect label".
 * @param environment the process environment, which may carry `ACCEPTANCE_ROW_LABELS`
 */
export function rowLabelsFromEnvironment(environment: NodeJS.ProcessEnv): RowLabelReader | undefined {
  if (!environment.ACCEPTANCE_ROW_LABELS) return undefined;
  const supplied = JSON.parse(environment.ACCEPTANCE_ROW_LABELS);
  return (row) => {
    const key = `${row.repo ?? environment.GITHUB_REPOSITORY ?? ""}#${row.number}`;
    if (!Array.isArray(supplied[key])) throw new TypeError(`ACCEPTANCE_ROW_LABELS names no labels for ${key}`);
    return supplied[key];
  };
}

function mutationReport(input: BodyReportInput): SectionReport {
  const body = sectionsTextOf(acceptanceSourceOf(input)) ?? input.body;
  return oneLine(mutationRecordReport({ body, diff: input.diff }));
}

function oneLine({ ok, line }: RecordVerdict) {
  return { ok, lines: [line] };
}

/**
 * Every report in `reports`, run in order and all of them, so an author fixing a body is told every refusal at once rather than one per round trip. The acceptance source is resolved once, so the file is read once and every report reads the same text.
 * @param input the body, diff and checkout the reports read
 * @param reports the reports to run, `CI_BODY_REPORTS` by default
 */
export function runCiBodyReports(input: BodyReportInput, reports: BodyReport[] = CI_BODY_REPORTS): SectionReport {
  const resolved = { ...input, acceptance: acceptanceSourceOf(input) };
  const results = reports.map(({ report }) => report(resolved));
  return { ok: results.every((result) => result.ok), lines: results.flatMap((result) => result.lines) };
}
