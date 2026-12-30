/**
 * The report on a body's `Acceptance:` and `Refutation:` sections: which are there, run them, and warn of a `History: full` nothing uses.
 */
import type { CommandRunner, SectionReport } from "../acceptance-report-and-closure.types.ts";
import { deriveClosureRequirements, handRunDeclaration, handRunEvidence, hasFullHistoryDeclaration, isFile, jobCapabilities, type Section } from "../command-classes-and-declarations.ts";
import { extractAcceptanceSection, extractSection } from "../suite-and-checkout-commands/pr-body-section-reading.ts";
import { namedTestFiles } from "../suite-and-checkout-commands/suite-test-file-population.ts";
import type { MissingOrDuplicateSection, ReportDependencies, SectionOccurrences } from "./body-sections-report.types.ts";
import { runSectionCommands } from "./section-run.ts";

/**
 * Refutation is optional, so its absence means there is nothing more to run, never a failure. A duplicate of either fails like a missing one, since an ambiguous body is not one to guess at.
 * `handRun` and `handRunEvidence` are read from the body and never taken from `dependencies`: a caller that could pass them could report a run as evidenced by text no body carries.
 * @param body the pull request's body text, or null when it was not read
 * @param run runs one acceptance command and returns its exit code; it is never asked to interpret one
 * @param dependencies forwarded to `classifyCommand`
 * @param dependencies.commandExists whether a token is an executable, defaulting to the real `$PATH` check
 * @param dependencies.capabilities the job's capabilities, defaulting to `jobCapabilities(body)`
 */
export function acceptanceReport(body: string | null, run: CommandRunner, dependencies: ReportDependencies = {}): SectionReport {
  const resolvedDependencies = resolvedDependenciesOf(body, dependencies);
  const section = extractAcceptanceSection(body);
  if (section.kind === "missing" || section.kind === "duplicate") return acceptanceSectionProblem(section);
  const acceptance = section.kind === "none"
    ? { ok: true, lines: [`ACCEPTANCE: NONE -> ${section.reason}`] }
    : runSectionCommands(section.commands, run, { prefix: "ACCEPTANCE", isPass: (code) => code === 0, ...resolvedDependencies });
  const refutation = extractRefutationSection(body);
  const refuted = refutationReport(refutation, run, resolvedDependencies);
  const lines = [...acceptance.lines, ...refuted.lines, ...historyWarningOf(body, section, refutation)];
  return { ok: acceptance.ok && refuted.ok, lines };
}

function resolvedDependenciesOf(body: string | null, dependencies: ReportDependencies) {
  return { capabilities: jobCapabilities(body), ...dependencies, handRun: handRunDeclaration(body) ?? undefined, handRunEvidence: handRunEvidence(body) ?? undefined };
}

function acceptanceSectionProblem(section: MissingOrDuplicateSection): SectionReport {
  if (section.kind === "missing") return { ok: false, lines: ["ACCEPTANCE: MISSING"] };
  return { ok: false, lines: [duplicateSectionLine("ACCEPTANCE", section)] };
}

function historyWarningOf(body: string | null, section: Section, refutation: Section): string[] {
  if (!hasFullHistoryDeclaration(body)) return [];
  const allCommands = [
    ...(section.kind === "commands" ? section.commands : []),
    ...(refutation.kind === "commands" ? refutation.commands : []),
  ];
  if (doesAnyCommandUseHistory(allCommands)) return [];
  return ["WARNING: `History: full` is declared, but no named test file "
    + "asks about its history -- this checkout is being deepened for nothing this PR uses."];
}

function refutationReport(refutation: ReturnType<typeof extractRefutationSection>, run: CommandRunner,
  dependencies: Omit<Parameters<typeof runSectionCommands>[2], "prefix" | "isPass">): SectionReport {
  if (refutation.kind === "duplicate") return { ok: false, lines: [duplicateSectionLine("REFUTATION", refutation)] };
  if (refutation.kind === "none") return { ok: true, lines: [`REFUTATION: NONE -> ${refutation.reason}`] };
  if (refutation.kind !== "commands") return { ok: true, lines: [] };
  return runSectionCommands(refutation.commands, run, { prefix: "REFUTATION", isPass: (code) => code !== 0, ...dependencies });
}

/**
 * The report line for a duplicate section, with every occurrence's line number and raw text, so an author can consolidate them without re-reading the body. It is shared by `Acceptance:` and `Refutation:`, so the wording cannot drift between the two.
 * @param prefix the section the line belongs to
 * @param section the duplicated section and where each occurrence sits
 * @param section.occurrences each occurrence, with its line number and raw text
 */
function duplicateSectionLine(prefix: "ACCEPTANCE" | "REFUTATION", section: SectionOccurrences): string {
  const named = section.occurrences.map((o) => `line ${o.line}: "${o.text}"`).join(", ");
  return `${prefix}: DUPLICATE -- ${section.occurrences.length} sections found (${named}) -- consolidate `
    + "into one; this parser refuses to guess whether you meant to run every one of them (see this file's "
    + "own header comment for why #540 is not #527's remedy)";
}

/**
 * A guard can only be shown to bite by a command whose success is a non-zero exit, so a refusal demonstration is read that way. It is optional, unlike `Acceptance:`, since most PRs never refuse anything.
 * @param body the pull request's body text, or null when it was not read
 */
export function extractRefutationSection(body: string | null): Section {
  return extractSection("Refutation", body);
}

/**
 * Whether any real test file named across `commands` asks about the checkout's history, whether or not the job has it.
 * @param commands the command lines the section runs
 */
function doesAnyCommandUseHistory(commands: string[]): boolean {
  return commands.some((command) => {
    return namedTestFiles(command).some((fileArgument) => {
      if (/[*?[{]/.test(fileArgument) || !isFile(fileArgument)) return false;
      return deriveClosureRequirements(fileArgument).some((hit) => hit.requirement === "history");
    });
  });
}
