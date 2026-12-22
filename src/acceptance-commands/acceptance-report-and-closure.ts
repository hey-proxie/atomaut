import { readFileSync } from "node:fs";
import { join } from "node:path";
import { defectClassReport } from "../defect-class-line.ts";
import { sectionsTextOf, sourceLine, type AcceptanceSource } from "../acceptance-file.ts";
import {
  extractAcceptanceSection, primaryCheckoutCdReason, tsxAcceptanceReason,
} from "./suite-and-checkout-commands.ts";
import { MEASURED_HEADING } from "./acceptance-report-and-closure-m1.ts";
import { FIRST_FLOW_FILE, NEEDS_A_PERSON_LINE, acceptanceReport, acceptanceSourceOf, changedFilesOfThisPullRequest, ciClosesReport, closedRowsOf, mutationRecordReport, oneLine, openedSection, prAuthorFromEnv, rowLabelsFromEnv, runForReal, wholeSuiteNote } from "./acceptance-report-and-closure-m2.ts";
import type { BodyReportInput, DiffReading } from "./acceptance-report-and-closure-m2.ts";
export { FIRST_FLOW_FILE, acceptanceReport, acceptanceSourceOf, changedFilesOfThisPullRequest, ciClosesReport, closesDeclarationReport, closesReferences, extractClosesDeclaration, extractMutationSection, mutationRecordReport, prAuthorFromEnv, rowLabelsFromEnv, testFilesAmong, wholeSuiteNote } from "./acceptance-report-and-closure-m2.ts";
export type { BodyReportInput, DiffReading } from "./acceptance-report-and-closure-m2.ts";
export { classifyCommand, extractRefutationSection, testFileArgumentsResolve, unmetCommandClosureRequirements } from "./acceptance-report-and-closure-m1.ts";

const ANY_HEADING = /^\s*#{1,6}\s+\S/;
const FENCE_LINE = /^\s*```/;
const PROMPTED_COMMAND = /^\s*\$\s+\S/;
const UNPROMPTED_COMMAND = /^\s*(?:pnpm|npx|npm|node|git|gh|grep|rg|sed|awk|cat|ls|find|python3?|bash|sh|wc)\b/;

/**
 * THE VERDICT for `## Measured`: absent (nothing claimed), present with a command and its output beneath
 * (passes), present without one, or declared twice (both fail, as a duplicate `Mutation:` does).
 */
export function measuredSectionReport(body: string | null | undefined): { ok: boolean; line: string; } {
  const sections = measuredSections(body ?? "");
  if (sections.length === 0) {
    return { ok: true, line: "MEASURED: NOT DECLARED -- the body claims no measurement" };
  }
  if (sections.length > 1) {
    return { ok: false, line: "MEASURED: DUPLICATE -- more than one `## Measured` section; keep one" };
  }
  if (hasCommandWithOutput(sections[0])) return { ok: true, line: "MEASURED: RECORDED" };
  return { ok: false, line: "MEASURED: MALFORMED -- a `## Measured` section holds no fenced block with a "
    + "command and, on the line directly under it, what it printed. Paste the run at the head being "
    + "opened (command, then its output, in one fence), or delete the section if the body claims no measurement" };
}

/**
 * Does one of the section's fenced blocks hold a command with something it printed directly beneath?
 */
function hasCommandWithOutput(section: string[]): boolean {
  for (const fence of section.join("\n").match(/```[\s\S]*?```/g) ?? []) {
    if (fenceHasCommandPair(fence)) return true;
  }
  return false;
}

function fenceHasCommandPair(fence: string): boolean {
  const lines = fence.split("\n").slice(1, -1).filter((line) => line.trim() !== "");
  for (let i = 0; i < lines.length - 1; i += 1) {
    if (looksLikeCommand(lines[i]) && !looksLikeCommand(lines[i + 1])) return true;
  }
  return false;
}

function looksLikeCommand(line: string | undefined): boolean {
  return line !== undefined && (PROMPTED_COMMAND.test(line) || UNPROMPTED_COMMAND.test(line));
}

/**
 * The body of every `## Measured` heading, each up to the next heading OUTSIDE a fence -- a `# comment`
 * line inside a fenced block is shell text, not a heading.
 */
function measuredSections(body: string): string[][] {
  const lines = body.replace(/<!--[\s\S]*?-->/g, "").split(/\r\n|\r|\n/);
  const sections: string[][] = [];
  let current: string[] | null = null;
  let inFence = false;
  for (const line of lines) {
    const isHeading = !inFence && [MEASURED_HEADING, ANY_HEADING].some((heading) => heading.test(line));
    if (isHeading) current = openedSection(line, sections);
    else {
      inFence = FENCE_LINE.test(line) ? !inFence : inFence;
      current?.push(line);
    }
  }
  return sections;
}

export const FIRST_FLOW_FILES: readonly string[] = [FIRST_FLOW_FILE, ".github/workflows/merge-bot.yml"];

/**
 * THE VERDICT for a merge flow's first install (A11-291). A pull request that ADDS `.github/workflows/auto-arm.yml` or `.github/workflows/merge-bot.yml` gives a repository its first arm bot or merge bot, so nothing can merge it: a person does, and approved pull
 * requests sat for a day with the board calling them "Awaiting review" (a11ign/plugin#10). Its body says so on a line of its own, `Needs a person to merge: <why>`, and the board's card says it the day the pull request is approved. A pull request that adds no such
 * file owes nothing, and a diff this job could not read, or that does not say which files it added, is named as unchecked and does not fail.
 */
export function firstMergeFlowReport({ body, diff }: { body: string | null | undefined; diff: DiffReading; }): { ok: boolean; line: string; } {
  if (!diff.ok) return { ok: true, line: `FIRST-FLOW: UNCHECKED -- could not read the diff (${diff.why}); a pull request that adds ${FIRST_FLOW_FILES.join(" or ")} owes a \`Needs a person to merge:\` line` };
  if (diff.added === undefined) return { ok: true, line: "FIRST-FLOW: UNCHECKED -- the diff does not say which files it adds" };
  const added = FIRST_FLOW_FILES.find((file) => diff.added?.includes(file));
  if (added === undefined) return { ok: true, line: `FIRST-FLOW: NOT REQUIRED -- the diff adds no ${FIRST_FLOW_FILES.join(" or ")}` };
  return NEEDS_A_PERSON_LINE.test(body ?? "") ? { ok: true, line: "FIRST-FLOW: DECLARED -- the body says a person merges it" }
    : { ok: false, line: `FIRST-FLOW: MISSING -- this pull request adds ${added}, the repository's first merge flow, so no bot exists to merge it. Its body says so on a line of its own: \`Needs a person to merge: <why>\`` };
}

export type BodyReport = { name: string, report: (input: BodyReportInput) => { ok: boolean, lines: string[] } };

/**
 * #3209: THE REPORTS CI'S ACCEPTANCE JOB RUNS OVER A PR BODY, AS ONE LIST. `main` below and `pr-open.ts`'s
 * `checkBody` both iterate THIS value, so a fifth body check reaches `pr:open` and `pr:edit` with no second edit.
 * It was two spellings of one list: the CLI entry grew a `Mutation:` and a `## Measured` report and `checkBody`
 * kept its copy of two, so a body passed `pr:open` and went red in CI on `MUTATION: MISSING` -- 8 of the 9
 * acceptance failures sampled on #928, paperwork knowable before the pull request existed.
 *
 * ORDER IS THE ORDER CI PRINTS THEM IN, and `acceptance` is first because it is the one that RUNS something.
 * Not frozen, so a test can add an entry and watch `checkBody` run it; nothing in the tree appends to it.
 */
export const CI_BODY_REPORTS: BodyReport[] = [
  { name: "acceptance", report: (input) => {
    const source = acceptanceSourceOf(input);
    const named = sourceLine(source);
    const text = sectionsTextOf(source);
    // Two files are refused as two `Acceptance:` headers in one body are, and nothing is run from either.
    if (text === null) return { ok: false, lines: [`ACCEPTANCE: DUPLICATE -- ${named}; a pull request adds ONE acceptance file`] };
    // #4322: BEFORE the command runs, because running it is the harm on the host -- it would read the primary checkout.
    const primary = primaryCheckoutCdReason(text, "ACCEPTANCE");
    if (primary) return { ok: false, lines: [named, primary] };
    // agent-org#870: for the same reason -- `pr:open` and CI run the line, and it cannot load `tsx`.
    const tsx = tsxAcceptanceReason(text, "ACCEPTANCE");
    if (tsx) return { ok: false, lines: [named, tsx] };
    const report = acceptanceReport(text, input.run);
    const declared = extractAcceptanceSection(text);
    const notes = declared.kind === "commands" ? wholeSuiteNote(declared.commands) : [];
    return { ok: report.ok, lines: [named, ...report.lines, ...notes] };
  } },
  { name: "closes", report: ({ body }) => oneLine(ciClosesReport(body)) },
  { name: "class", report: ({ body, rowLabels }) => oneLine(defectClassReport({ body, rows: closedRowsOf(body), rowLabels })) },
  { name: "mutation", report: (input) => oneLine(mutationRecordReport({ body: sectionsTextOf(acceptanceSourceOf(input)) ?? input.body, diff: input.diff })) },
  { name: "measured", report: ({ body }) => oneLine(measuredSectionReport(body)) },
  { name: "first-flow", report: ({ body, diff }) => oneLine(firstMergeFlowReport({ body, diff })) },
];

/**
 * The same, for a caller that holds only the body: the public entry for the workflow's own reads of the sections (`hasFullHistoryDeclaration`),
 * which must come from the same text the commands do. Reads the checkout at `cwd`.
 */
export function acceptanceSourceOfThisPullRequest(body: string, cwd: string = process.cwd(), author?: string, extra: Partial<BodyReportInput> = {}): AcceptanceSource {
  return acceptanceSourceOf(thisPullRequestInput(body, cwd, author, extra));
}

/**
 * The input a report run over THIS pull request is handed: its diff and files read from the checkout at `cwd`, `extra` laid over it. Apart from
 * `acceptanceSourceOfThisPullRequest` and `ciInputOf`, which both lay `extra` over it, so a test can see the `author` each hands the reader.
 */
export function thisPullRequestInput(body: string, cwd: string, author?: string, extra: Partial<BodyReportInput> = {}): BodyReportInput {
  return { body, run: () => 0, diff: changedFilesOfThisPullRequest(cwd), readFile: (path) => readFileSync(join(cwd, path), "utf8"), author, ...extra };
}

/**
 * What the CLI entry hands the reports: the body from `PR_BODY` and the author from `PR_AUTHOR` (`prAuthorFromEnv`), the rest from `env` and the
 * checkout at `cwd`. `main` is this and a print, so a test reads the whole wiring without spawning it.
 */
export function ciInputOf(env: NodeJS.ProcessEnv, cwd: string = process.cwd()): BodyReportInput {
  return thisPullRequestInput(env.PR_BODY ?? "", cwd, prAuthorFromEnv(env), { run: runForReal, rowLabels: rowLabelsFromEnv(env) });
}

/**
 * Every report in `reports`, run in order and ALL of them, so an author fixing a body is told every refusal at
 * once rather than one per round trip. `reports` is read at call time, which is what lets a test see a
 * report added to `CI_BODY_REPORTS` reach a caller that never named it.
 */
export function runCiBodyReports(input: BodyReportInput, reports: BodyReport[] = CI_BODY_REPORTS): { ok: boolean; lines: string[]; } {
  // Resolved once, so the file is read once and every report that reads the `Acceptance:` family reads the same text.
  const resolved = { ...input, acceptance: acceptanceSourceOf(input) };
  const results = reports.map(({ report }) => report(resolved));
  return { ok: results.every((result) => result.ok), lines: results.flatMap((result) => result.lines) };
}
