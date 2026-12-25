import { readFileSync } from "node:fs";
import { join } from "node:path";
import { defectClassReport } from "../failures/defect-class-line.ts";
import { resolveAcceptanceSource, sectionsTextOf, sourceLine } from "../specs/acceptance-file.ts";
import type { AcceptanceSource } from "../specs/acceptance-file.types.ts";
import { deriveClosureRequirements, handRunDeclaration, handRunEvidence, hasFullHistoryDeclaration, isFile, jobCapabilities, needsToken, testFileRequirements, type Classification, type ClosesReference, type JobCapabilities, type Section } from "./command-classes-and-declarations.ts";
import { extractAcceptanceSection, extractSection, namedTestFiles, primaryCheckoutCdReason, runAcceptanceCommand, runsTheWholeSuite, stripTrailingCommentary, tsxAcceptanceReason } from "./suite-and-checkout-commands.ts";
import { classifyCommand, testFileArgumentsResolve } from "./acceptance-report-and-closure/command-line-checks.ts";
import { type DiffReading, mutationRecordReport, measuredSectionReport, firstMergeFlowReport } from "./acceptance-report-and-closure/mutation-measured-and-first-flow-records.ts";
import { ciClosesReport, extractClosesDeclaration } from "./acceptance-report-and-closure/closes-declaration-reading.ts";
import { changedFilesOfThisPullRequest } from "./acceptance-report-and-closure/pull-request-changed-files.ts";
export { testFileArgumentsResolve, classifyCommand, unmetCommandClosureRequirements } from "./acceptance-report-and-closure/command-line-checks.ts";
export { ciClosesReport, closesDeclarationReport, extractClosesDeclaration } from "./acceptance-report-and-closure/closes-declaration-reading.ts";
export { mutationRecordReport, testFilesAmong, extractMutationSection, measuredSectionReport, FIRST_FLOW_FILE, FIRST_FLOW_FILES, firstMergeFlowReport } from "./acceptance-report-and-closure/mutation-measured-and-first-flow-records.ts";
export type { DiffReading } from "./acceptance-report-and-closure/mutation-measured-and-first-flow-records.ts";
export { changedFilesOfThisPullRequest } from "./acceptance-report-and-closure/pull-request-changed-files.ts";

function acceptanceBodyReport(input: BodyReportInput): { ok: boolean; lines: string[]; } {
  const source = acceptanceSourceOf(input);
  const named = sourceLine(source);
  const text = sectionsTextOf(source);
  if (text === null) return { ok: false, lines: [`ACCEPTANCE: DUPLICATE -- ${named}; a pull request adds ONE acceptance file`] };
  return acceptanceTextReport(named, text, input.run);
}

function acceptanceTextReport(named: string, text: string, run: (command: string) => number): { ok: boolean; lines: string[]; } {
  const primary = primaryCheckoutCdReason(text, "ACCEPTANCE");
  if (primary) return { ok: false, lines: [named, primary] };
  const tsx = tsxAcceptanceReason(text, "ACCEPTANCE");
  if (tsx) return { ok: false, lines: [named, tsx] };
  const report = acceptanceReport(text, run);
  const declared = extractAcceptanceSection(text);
  const notes = declared.kind === "commands" ? wholeSuiteNote(declared.commands) : [];
  return { ok: report.ok, lines: [named, ...report.lines, ...notes] };
}

/**
 * A NOTE, NEVER A REFUSAL, when a PR's Acceptance re-runs what `ts` is already running.
 *
 * `ci.yml`'s `ts` job runs every test the diff reaches, IN PARALLEL WITH THIS JOB, on the same tree. So a
 * suite-wide command here runs tests that are already running. Measured 2026-09-19 over four runs: `ts`
 * 154-176 s beside `acceptance` 186-193 s for one change -- roughly half the wall clock of landing
 * anything, and it was the chairman's own habit in every PR written that day.
 *
 * IT IS A NOTE AND NOT A REFUSAL ON PURPOSE. A suite-wide command is genuinely right for a runner
 * upgrade, a dependency bump, or a config change with no single owner, and nothing here can tell those
 * from a habit. Guessing at intent is the defect this file warns about elsewhere, so it states the cost
 * and leaves the judgment with the author -- the way `no-magic-numbers` is a warning in this repo rather
 * than an error.
 *
 * @param commands the Acceptance commands as declared
 * @returns zero or one note line
 */
export function wholeSuiteNote(commands: string[]): string[] {
  const offenders = commands.filter((command) => duplicatesTheTsJob(command));
  if (offenders.length === 0) return [];
  return [`NOTE: Acceptance re-runs a suite ci.yml's \`ts\` job is already running in parallel on this `
    + `same tree (${offenders.join("; ")}) -- about 190s paid twice. Name what proves THIS row instead, `
    + "unless the row's claim really is \"the whole suite still passes\" (a runner or dependency "
    + "change), in which case say so on the row."];
}

/**
 * Does this command re-run a suite that `ci.yml`'s `ts` job is already running?
 *
 * NOT `runsTheWholeSuite`, AND THE DIFFERENCE IS THE POINT -- the first version of this reused it and
 * silently missed the case it was written for. That predicate asks "what population does this command
 * execute", to decide which CAPABILITIES it needs, and its own comment explains why it deliberately
 * excludes `test:python`: a pytest tree is not the `.test.ts` glob its callers walk. This asks a
 * different question -- "is this work `ts` has already done" -- and `test:org` and `test:all` answer yes
 * to it while answering no to the other. Two questions, two predicates; widening the capability one to
 * serve this would break the gate it exists for.
 * @param command the Acceptance command line
 */
function duplicatesTheTsJob(command: string) {
  return /(?:^|&&|\|\||;)\s*p?npm\s+(?:run\s+)?(?:test|test:ts|test:org|test:all)(?![:\w-])/
    .test(command.trim());
}

/**
 * Refutation is optional, so its absence means there is nothing more to run, never a failure. A duplicate of either fails like a missing one, since an ambiguous body is not one to guess at.
 * `handRun` and `handRunEvidence` are read from the body and never taken from `deps`: a caller that could pass them could report a run as evidenced by text no body carries.
 * @param body the pull request's body text, or null or undefined when it was not read
 * @param run runs one acceptance command and returns its exit code; it is never asked to interpret one
 * @param deps forwarded to `classifyCommand`
 * @param deps.commandExists whether a token is an executable, defaulting to the real `$PATH` check
 * @param deps.capabilities the job's capabilities, defaulting to `jobCapabilities(body)`
 */
export function acceptanceReport(body: string | null | undefined, run: (command: string) => number, deps: { commandExists?: (token: string) => boolean; capabilities?: JobCapabilities; } = {}): { ok: boolean; lines: string[]; } {
  const resolvedDeps = resolvedDepsOf(body, deps);
  const section = extractAcceptanceSection(body);
  if (section.kind === "missing" || section.kind === "duplicate") return acceptanceSectionProblem(section);
  const acceptance = section.kind === "none"
    ? { ok: true, lines: [`ACCEPTANCE: NONE -> ${section.reason}`] }
    : runSectionCommands(section.commands, run, { prefix: "ACCEPTANCE", isPass: (code) => code === 0, ...resolvedDeps });
  const refutation = extractRefutationSection(body);
  const refuted = refutationReport(refutation, run, resolvedDeps);
  const lines = [...acceptance.lines, ...refuted.lines, ...historyWarningOf(body, section, refutation)];
  return { ok: acceptance.ok && refuted.ok, lines };
}

function resolvedDepsOf(body: string | null | undefined, deps: { commandExists?: (token: string) => boolean; capabilities?: JobCapabilities; }) {
  return { capabilities: jobCapabilities(body), ...deps, handRun: handRunDeclaration(body), handRunEvidence: handRunEvidence(body) };
}

function acceptanceSectionProblem(section: Extract<Section, { kind: "missing" | "duplicate" }>): { ok: boolean; lines: string[]; } {
  if (section.kind === "missing") return { ok: false, lines: ["ACCEPTANCE: MISSING"] };
  return { ok: false, lines: [duplicateSectionLine("ACCEPTANCE", section)] };
}

function historyWarningOf(body: string | null | undefined, section: Section, refutation: Section): string[] {
  if (!hasFullHistoryDeclaration(body)) return [];
  const allCommands = [
    ...(section.kind === "commands" ? section.commands : []),
    ...(refutation.kind === "commands" ? refutation.commands : []),
  ];
  if (anyCommandUsesHistory(allCommands)) return [];
  return ["WARNING: `History: full` is declared, but no named test file declares "
    + "`// requires: history` -- this checkout is being deepened for nothing this PR uses."];
}

function refutationReport(refutation: ReturnType<typeof extractRefutationSection>, run: (command: string) => number,
  deps: Omit<Parameters<typeof runSectionCommands>[2], "prefix" | "isPass">): { ok: boolean; lines: string[]; } {
  if (refutation.kind === "duplicate") return { ok: false, lines: [duplicateSectionLine("REFUTATION", refutation)] };
  if (refutation.kind === "none") return { ok: true, lines: [`REFUTATION: NONE -> ${refutation.reason}`] };
  if (refutation.kind !== "commands") return { ok: true, lines: [] };
  return runSectionCommands(refutation.commands, run, { prefix: "REFUTATION", isPass: (code) => code !== 0, ...deps });
}

/**
 * Runs every command in a `{ kind: "commands" }` section and reports each line, folding failures into `ok`.
 * It is split out of `acceptanceReport` to keep that function within the lint complexity budget.
 * A `History: full` with no historical fixture gets a warning, never a refusal, since the cost is only time: the one thing it must not become is a flag that turns a red check green.
 * A declared hand-run never silences a refusal beside it, or the declaration would become the line that turns a red check green.
 * A hand-run is the one positive claim here, so its `ok` stays true only when its run is pasted into the body: nothing else required the pasted run to exist.
 * A section that executed nothing is not a section that passed, and a refused line passes only beside a line that ran.
 * The check applies to Acceptance only: a Refutation may declare `pnpm run mutate`, which the classifier refuses by design, because its exit 0 means the guard bites.
 * @param commands the command lines of the section
 * @param run runs one command and returns its exit code
 * @param options the section's prefix and pass test, the job's capabilities, and the hand-run declarations
 * @param options.prefix which section the lines belong to
 * @param options.isPass whether an exit code counts as a pass
 * @param options.commandExists whether a token is an executable
 * @param options.capabilities the job's capabilities
 * @param options.handRun the body's `Hand-run:` declaration, or null
 * @param options.handRunEvidence the body's pasted hand-run output, or null
 */
function runSectionCommands(commands: string[], run: (command: string) => number, options: SectionRunOptions): { lines: string[]; ok: boolean; } {
  const results = commands.map((command) => runOneCommand(command, run, options));
  const lines = results.map((result) => result.line);
  const ran = results.filter((result) => result.executed).length;
  const handRun = results.filter((result) => result.handRun).length;
  const ok = results.every((result) => result.ok);
  const isAllHandRun = options.prefix === "ACCEPTANCE" && commands.length > 0 && ran === 0 && handRun === commands.length;
  if (isAllHandRun) return allHandRunReport({ lines, ok }, options);
  if (options.prefix === "ACCEPTANCE" && commands.length > 0 && ran === 0) return { lines: [...lines, executedNothingLine(options.prefix)], ok: false };
  return { lines, ok };
}

function executedNothingLine(prefix: "ACCEPTANCE" | "REFUTATION"): string {
  return `${prefix}: EXECUTED NOTHING -- every command above was refused, so this job `
    + "verified nothing and must not report success. Declare at least one command this job can "
    + "actually run: it has no token, no fleet and no corpus, and it runs commands taken from a PR "
    + "body. A refusal beside a command that RAN is a partial answer; a refusal beside no command at "
    + "all is the absence of one.";
}

type SectionRunOptions = {
  prefix: "ACCEPTANCE" | "REFUTATION"; isPass: (code: number) => boolean;
  commandExists?: (token: string) => boolean; capabilities?: JobCapabilities;
  handRun?: string | null; handRunEvidence?: string | null;
};

function allHandRunReport({ lines, ok }: { lines: string[]; ok: boolean; },
  { prefix, handRunEvidence }: { prefix: "ACCEPTANCE" | "REFUTATION"; handRunEvidence?: string | null; }): { lines: string[]; ok: boolean; } {
  const loud = [...lines, `${prefix}: NOTHING RAN HERE -- every command above is a declared hand-run, so `
    + "this job verified NOTHING and is not claiming otherwise. The verdict is the output pasted into "
    + "the PR body by whoever holds the credential, read by a human; this line is not a pass."];
  if (handRunEvidence) return { lines: loud, ok };
  return { lines: [...loud, missingHandRunOutputLine(prefix)], ok: false };
}

/**
 * Runs one command and produces its report line and pass/fail, shared by `Acceptance:` (success is exit 0) and `Refutation:` (success is any non-zero exit), so the classification and the file-argument check cannot drift between the two.
 * The truncated `executable` is used only for classification and execution, so the report keeps the text the author wrote.
 * A declared hand-run is its own line shape: REFUSED reads as nobody's problem, while this line says a human owes a run. It counts only under `Acceptance:`, since the declaration is a claim about those commands alone; honouring it under `Refutation:` would turn an unrelated refutation into a human's claimed run.
 * A whole-suite command names no file, so refusing it means the PR declared no acceptance this job can act on; reporting that as a pass would make "verified" mean "unexamined". The message names the fix, since a refusal a reader cannot follow gets routed around.
 * A `prose` line is a failure, not a refusal: it was never a command, and that fault needs a different fix.
 * The file arguments are checked before running, since a glob that matches nothing has an exit code that cannot be trusted. A glob matching nothing counts as executed: it is a failure of the line, not a capability this job lacks.
 * An unparseable line was never attempted, so it is REFUSED and not RAN; `ok` stays true because this check cannot tell whether the line is good.
 * A `Refutation:` command that exits 0 is the failure that matters, since the guard was never shown to bite.
 * @param command the command line as the PR body wrote it
 * @param run runs one command and returns its exit code
 * @param options the section's prefix and pass test, the job's capabilities, and the hand-run declaration
 * @param options.prefix which section the line belongs to
 * @param options.isPass whether an exit code counts as a pass
 * @param options.commandExists whether a token is an executable
 * @param options.capabilities the job's capabilities
 * @param options.handRun the body's `Hand-run:` declaration for the section, or null
 */
function runOneCommand(command: string, run: (command: string) => number, options: LineRunOptions): CommandResult {
  const executable = stripTrailingCommentary(command);
  const classification = classifyCommand(executable, { commandExists: options.commandExists, capabilities: options.capabilities, section: options.prefix });
  if (options.handRun && isRefusedHandRun(options, executable, classification)) return refusedHandRunResult(options.prefix, command, options.handRun);
  if (classification.verdict === "refused") return runsTheWholeSuite(executable) ? wholeSuiteRefusal(options.prefix, command, classification.reason) : refusedLine(options.prefix, command, classification.reason);
  if (classification.verdict === "prose") return { executed: false, line: `${options.prefix}: "${command}" ${classification.reason}`, ok: false };
  return runAllowedCommand(command, run, options);
}

function isRefusedHandRun(options: LineRunOptions, executable: string, classification: Classification): boolean {
  return options.prefix === "ACCEPTANCE" && classification.verdict === "refused" && !options.capabilities?.token && needsToken(executable);
}

function refusedHandRunResult(prefix: "ACCEPTANCE" | "REFUTATION", command: string, handRun: string): CommandResult {
  return { executed: false, handRun: true, ok: true,
    line: `${prefix}: NOT RUN ${command} -> declared hand-run: ${handRun}. This job has no credential `
      + "and did not attempt it; nothing here verified this command. Paste the run into the PR body "
      + "under a `## Hand-run output` heading -- #2118: a body that declares a hand-run and pastes "
      + "nothing is now REFUSED, because the declaration alone is a claim with no evidence behind it." };
}

function wholeSuiteRefusal(prefix: "ACCEPTANCE" | "REFUTATION", command: string, reason: string): CommandResult {
  return { executed: false, line: `${prefix}: REFUSED ${command} -> ${reason}\n`
    + "  Name the files this change is verified by. This job has no token and no corpus, and it runs "
    + "commands taken from a PR body, so it cannot run the whole suite -- a PR whose author cannot "
    + "name a file that verifies it has no acceptance.", ok: false };
}

function refusedLine(prefix: "ACCEPTANCE" | "REFUTATION", command: string, reason: string): CommandResult {
  return { executed: false, line: `${prefix}: REFUSED ${command} -> ${reason}`, ok: true };
}

function runAllowedCommand(command: string, run: (command: string) => number, options: LineRunOptions): CommandResult {
  const executable = stripTrailingCommentary(command);
  const fileCheck = testFileArgumentsResolve(executable);
  if (!fileCheck.ok) return unresolvedFileResult(options.prefix, command, fileCheck);
  const code = run(executable);
  const passed = options.isPass(code);
  const verb = options.prefix === "ACCEPTANCE" ? (passed ? "pass" : "fail") : (passed ? "refused" : "fail (did not refuse)");
  return { executed: true, line: `${options.prefix}: RAN ${command} -> ${verb} (exit ${code})`, ok: passed };
}

function unresolvedFileResult(prefix: "ACCEPTANCE" | "REFUTATION", command: string, fileCheck: { ok: false; missing: string[]; } | { ok: false; unparseable: string; }): CommandResult {
  if ("unparseable" in fileCheck) {
    return { executed: false, ok: true,
      line: `${prefix}: REFUSED ${command} -> cannot check this line: it contains ${fileCheck.unparseable}, `
        + "so the arguments to `tsx --test` are not this command's argv" };
  }
  return { executed: true, line: `${prefix}: RAN ${command} -> fail (matched no file: ${fileCheck.missing.join(", ")})`, ok: false };
}

type LineRunOptions = {
  prefix: "ACCEPTANCE" | "REFUTATION"; isPass: (code: number) => boolean;
  commandExists?: (token: string) => boolean; capabilities?: JobCapabilities;
  handRun?: string | null;
};

type CommandResult = { line: string; ok: boolean; executed: boolean; handRun?: boolean; };

/**
 * The refusal for a hand-run with no pasted output. It says what it checked and what it did not, since a reader who takes only the first sentence must not think more was verified. It names the heading to add, since a refusal whose remedy must be inferred gets routed around, by deleting the `Hand-run:` line that made the row honest.
 * @param prefix the section the line belongs to
 */
function missingHandRunOutputLine(prefix: "ACCEPTANCE" | "REFUTATION"): string {
  return `${prefix}: NO HAND-RUN OUTPUT -- every command above is a declared hand-run and this body `
    + "pastes no output, so the only thing asserting the run happened is the line declaring that it "
    + "should. Add a `## Hand-run output` heading (or a `**Hand-run output:**` line) and paste under it "
    + "what you ran and what it printed.\n"
    + "  WHAT THIS CHECKED: that such a section exists and is not empty -- that a human wrote something "
    + "there. WHAT IT DID NOT CHECK: whether that text is this command's output. Nothing in this job "
    + "holds the credential, so nothing here can re-run the command and compare; a human reads it.";
}

/**
 * The report line for a duplicate section, with every occurrence's line number and raw text, so an author can consolidate them without re-reading the body. It is shared by `Acceptance:` and `Refutation:`, so the wording cannot drift between the two.
 * @param prefix the section the line belongs to
 * @param section the duplicated section and where each occurrence sits
 * @param section.occurrences each occurrence, with its line number and raw text
 */
function duplicateSectionLine(prefix: "ACCEPTANCE" | "REFUTATION", section: { occurrences: { line: number; text: string; }[]; }): string {
  const named = section.occurrences.map((o) => `line ${o.line}: "${o.text}"`).join(", ");
  return `${prefix}: DUPLICATE -- ${section.occurrences.length} sections found (${named}) -- consolidate `
    + "into one; this parser refuses to guess whether you meant to run every one of them (see this file's "
    + "own header comment for why #540 is not #527's remedy)";
}

/**
 * A guard can only be shown to bite by a command whose success is a non-zero exit, so a refusal demonstration is read that way. It is optional, unlike `Acceptance:`, since most PRs never refuse anything.
 * @param body the pull request's body text, or null or undefined when it was not read
 */
export function extractRefutationSection(body: string | null | undefined): Section {
  return extractSection("Refutation", body);
}

/**
 * Whether any real test file named across `commands` declares `// requires: history`. It is checked apart from `unmetCommandRequirements`, which asks whether a declared requirement is satisfied, not whether the declaration exists at all.
 * A file naming `requires: history` counts as using it whether or not the job has it, and so does a file whose closure reaches `history` with no header, since a header that omits a real dependency must not read as unused.
 * @param commands the command lines the section runs
 */
function anyCommandUsesHistory(commands: string[]): boolean {
  return commands.some((command) => {
    return namedTestFiles(command).some((fileArg) => {
      if (/[*?[{]/.test(fileArg) || !isFile(fileArg)) return false;
      if (testFileRequirements(readFileSync(fileArg, "utf8")).includes("history")) return true;
      return deriveClosureRequirements(fileArg).some((hit) => hit.requirement === "history");
    });
  });
}

/**
 * `rowLabels` is the caller's reader of a row's labels (#4123); it throws when the read is refused and is absent where the caller cannot ask, which `defect-class-line.ts` prints as NOT CHECKED
 */
export type BodyReportInput = { body: string, run: (command: string) => number, diff: DiffReading, rowLabels?: (row: { repo: string | null, number: number }) => string[],
  /** ADR 0044: where the `Acceptance:` family is read from. Absent, it is resolved from `diff.added` and `readFile`, so no caller has to. */
  acceptance?: AcceptanceSource, readFile?: (path: string) => string,
  /** The pull request's author (`PR_AUTHOR`), handed to the acceptance reader and used for nothing yet (agent-org#666). Absent when unknown, never `""`. */
  author?: string,
  /** The reader `acceptanceSourceOf` calls. A seam, so a test can see WHAT it was handed (the reader ignores `author`, so no verdict shows it). */
  resolveSource?: typeof resolveAcceptanceSource };

export type BodyReport = { name: string, report: (input: BodyReportInput) => { ok: boolean, lines: string[] } };

/**
 * `main` and `pr-open.ts`'s `checkBody` both iterate this one list, so a new body check reaches `pr:open` and `pr:edit` with no second edit. The order is the order CI prints them in, and `acceptance` is first because it is the one that runs something.
 * The acceptance report refuses a file that is a duplicate, and refuses a primary-checkout `cd` before it runs, since running it would read the primary checkout on the host. It also refuses a `tsx` line before it runs, since `pr:open` and CI run the line and cannot load `tsx` there.
 */
export const CI_BODY_REPORTS: BodyReport[] = [
  { name: "acceptance", report: acceptanceBodyReport },
  { name: "closes", report: ({ body }) => oneLine(ciClosesReport(body)) },
  { name: "class", report: ({ body, rowLabels }) => oneLine(defectClassReport({ body, rows: closedRowsOf(body), rowLabels })) },
  { name: "mutation", report: (input) => oneLine(mutationRecordReport({ body: sectionsTextOf(acceptanceSourceOf(input)) ?? input.body, diff: input.diff })) },
  { name: "measured", report: ({ body }) => oneLine(measuredSectionReport(body)) },
  { name: "first-flow", report: ({ body, diff }) => oneLine(firstMergeFlowReport({ body, diff })) },
];

/**
 * The same, for a caller that holds only the body: the public entry for the workflow's own reads of the sections (`hasFullHistoryDeclaration`), which must come from the same text the commands do. Reads the checkout at `cwd`.
 * @param body the pull request's body text
 * @param cwd the checkout the diff and the files are read from
 * @param given the pull request's author, when known, and any other field laid over the input built from the checkout
 */
export function acceptanceSourceOfThisPullRequest(body: string, cwd: string = process.cwd(), given: Partial<BodyReportInput> = {}): AcceptanceSource {
  return acceptanceSourceOf(thisPullRequestInput(body, cwd, given));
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
 * What the CLI entry hands the reports: the body from `PR_BODY` and the author from `PR_AUTHOR` (`prAuthorFromEnv`), the rest from `env` and the
 * checkout at `cwd`. `main` is this and a print, so a test reads the whole wiring without spawning it.
 */
export function ciInputOf(env: NodeJS.ProcessEnv, cwd: string = process.cwd()): BodyReportInput {
  return thisPullRequestInput(env.PR_BODY ?? "", cwd, { author: prAuthorFromEnv(env), run: runForReal, rowLabels: rowLabelsFromEnv(env) });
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
 * @param env the process environment
 */
export function prAuthorFromEnv(env: NodeJS.ProcessEnv): string | undefined {
  return env.PR_AUTHOR ? env.PR_AUTHOR : undefined;
}

/**
 * The rows the body's `Closes` names: none for `Closes: none`, missing or malformed, since the `closes` report refuses those itself.
 * @param body the pull request's body text
 */
function closedRowsOf(body: string): { repo: string | null; number: number; }[] {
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
export function closesReferences(declaration: { kind: "closes"; numbers: number[]; references?: ClosesReference[]; }): ClosesReference[] {
  return declaration.references ?? declaration.numbers.map((number) => ({ repo: null, number }));
}

/**
 * The labels are the ones the CI acceptance step is given, not ones it fetches: that step runs the author's own command and has no `GH_TOKEN`, so it cannot ask GitHub. With none set there is no reader, and the class report says NOT CHECKED rather than pass.
 * A row the map does not name throws, so a half-filled map is unknown for that row and not "no defect label".
 * @param env the process environment, which may carry `ACCEPTANCE_ROW_LABELS`
 */
export function rowLabelsFromEnv(env: NodeJS.ProcessEnv): ((row: { repo: string | null; number: number; }) => string[]) | undefined {
  if (!env.ACCEPTANCE_ROW_LABELS) return undefined;
  const supplied = JSON.parse(env.ACCEPTANCE_ROW_LABELS);
  return (row) => {
    const key = `${row.repo ?? env.GITHUB_REPOSITORY ?? ""}#${row.number}`;
    if (!Array.isArray(supplied[key])) throw new Error(`ACCEPTANCE_ROW_LABELS names no labels for ${key}`);
    return supplied[key];
  };
}

function oneLine({ ok, line }: { ok: boolean; line: string; }) {
  return { ok, lines: [line] };
}

/**
 * Every report in `reports`, run in order and all of them, so an author fixing a body is told every refusal at once rather than one per round trip. The acceptance source is resolved once, so the file is read once and every report reads the same text.
 * @param input the body, diff and checkout the reports read
 * @param reports the reports to run, `CI_BODY_REPORTS` by default
 */
export function runCiBodyReports(input: BodyReportInput, reports: BodyReport[] = CI_BODY_REPORTS): { ok: boolean; lines: string[]; } {
  const resolved = { ...input, acceptance: acceptanceSourceOf(input) };
  const results = reports.map(({ report }) => report(resolved));
  return { ok: results.every((result) => result.ok), lines: results.flatMap((result) => result.lines) };
}
