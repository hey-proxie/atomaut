import { execFileSync } from "node:child_process";
import { existsSync, globSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { changedFiles } from "../lib/changed-files.ts";
import { defectClassReport } from "../defect-class-line.ts";
import { resolveAcceptanceSource, sectionsTextOf, sourceLine, type AcceptanceSource } from "../acceptance-file.ts";
import { CLOSES_FIELD } from "../project-vocabulary.ts";
import { DEFAULT_KEYWORDS } from "../plugins/contracts/tracker.ts";
import { namedTicketClosesReport } from "../ticket-mode/ticket-references.ts";
import { CORPUS_PATTERNS, FLEET_LAB_PATTERNS, FULL_CAPABILITIES, MUTATE_PATTERN, SHELL_BLOCK_KEYWORDS, UNVERIFIABLE_BUILTINS, commandExists, deriveClosureRequirements, firstRealToken, handRunDeclaration, handRunEvidence, hasFullHistoryDeclaration, isFile, jobCapabilities, needsToken, stripLeadingCd, testFileRequirements, tokenRefusal, type Classification, type ClosesDeclaration, type ClosesReference, type JobCapabilities, type Section, unmetClosureRequirements } from "./command-classes-and-declarations.ts";
import { commandTable, extractAcceptanceSection, extractSection, leadingCdTarget, namedTestFiles, operationalScriptEntries, primaryCheckoutCdReason, runAcceptanceCommand, runsTheWholeSuite, stripTrailingCommentary, testFilesRunBy, tsxAcceptanceReason, tsxTestFileArgs, type CommandTable, unmetCommandRequirements } from "./suite-and-checkout-commands.ts";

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
  const resolvedDeps = { capabilities: jobCapabilities(body), ...deps,
    handRun: handRunDeclaration(body), handRunEvidence: handRunEvidence(body) };
  const section = extractAcceptanceSection(body);
  if (section.kind === "missing") {
    return { ok: false, lines: ["ACCEPTANCE: MISSING"] };
  }
  if (section.kind === "duplicate") {
    return { ok: false, lines: [duplicateSectionLine("ACCEPTANCE", section)] };
  }

  const acceptance = section.kind === "none"
    ? { ok: true, lines: [`ACCEPTANCE: NONE -> ${section.reason}`] }
    : runSectionCommands(section.commands, run, { prefix: "ACCEPTANCE", isPass: (code) => code === 0, ...resolvedDeps });
  const refutation = extractRefutationSection(body);
  const refuted = refutationReport(refutation, run, resolvedDeps);
  const lines = [...acceptance.lines, ...refuted.lines];
  if (hasFullHistoryDeclaration(body)) {
    const allCommands = [
      ...(section.kind === "commands" ? section.commands : []),
      ...(refutation.kind === "commands" ? refutation.commands : []),
    ];
    if (!anyCommandUsesHistory(allCommands)) {
      lines.push("WARNING: `History: full` is declared, but no named test file declares "
        + "`// requires: history` -- this checkout is being deepened for nothing this PR uses.");
    }
  }

  return { ok: acceptance.ok && refuted.ok, lines };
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
function runSectionCommands(commands: string[], run: (command: string) => number, options: {
        prefix: "ACCEPTANCE" | "REFUTATION"; isPass: (code: number) => boolean;
        commandExists?: (token: string) => boolean; capabilities?: JobCapabilities;
        handRun?: string | null; handRunEvidence?: string | null;
    }): { lines: string[]; ok: boolean; } {
  const results = commands.map((command) => runOneCommand(command, run, options));
  const lines = results.map((result) => result.line);
  const ran = results.filter((result) => result.executed).length;
  const handRun = results.filter((result) => result.handRun).length;
  let ok = results.every((result) => result.ok);
  const isAllHandRun = options.prefix === "ACCEPTANCE" && commands.length > 0 && ran === 0 && handRun === commands.length;
  if (isAllHandRun) return allHandRunReport({ lines, ok }, options);
  if (options.prefix === "ACCEPTANCE" && commands.length > 0 && ran === 0) {
    lines.push(`${options.prefix}: EXECUTED NOTHING -- every command above was refused, so this job `
      + "verified nothing and must not report success. Declare at least one command this job can "
      + "actually run: it has no token, no fleet and no corpus, and it runs commands taken from a PR "
      + "body. A refusal beside a command that RAN is a partial answer; a refusal beside no command at "
      + "all is the absence of one.");
    ok = false;
  }
  return { lines, ok };
}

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
function runOneCommand(command: string, run: (command: string) => number, { prefix, isPass, commandExists: exists, capabilities, handRun }: {
        prefix: "ACCEPTANCE" | "REFUTATION"; isPass: (code: number) => boolean;
        commandExists?: (token: string) => boolean; capabilities?: JobCapabilities;
        handRun?: string | null;
    }): { line: string; ok: boolean; executed: boolean; handRun?: boolean; } {
  const executable = stripTrailingCommentary(command);
  const classification = classifyCommand(executable, { commandExists: exists, capabilities, section: prefix });
  const isRefusedHandRun = prefix === "ACCEPTANCE" && handRun && classification.verdict === "refused"
    && !capabilities?.token && needsToken(executable);
  if (isRefusedHandRun) {
    return { executed: false, handRun: true, ok: true,
      line: `${prefix}: NOT RUN ${command} -> declared hand-run: ${handRun}. This job has no credential `
        + "and did not attempt it; nothing here verified this command. Paste the run into the PR body "
        + "under a `## Hand-run output` heading -- #2118: a body that declares a hand-run and pastes "
        + "nothing is now REFUSED, because the declaration alone is a claim with no evidence behind it." };
  }
  if (classification.verdict === "refused") {
    if (runsTheWholeSuite(executable)) {
      return { executed: false, line: `${prefix}: REFUSED ${command} -> ${classification.reason}\n`
        + "  Name the files this change is verified by. This job has no token and no corpus, and it runs "
        + "commands taken from a PR body, so it cannot run the whole suite -- a PR whose author cannot "
        + "name a file that verifies it has no acceptance.", ok: false };
    }
    return { executed: false, line: `${prefix}: REFUSED ${command} -> ${classification.reason}`, ok: true };
  }
  if (classification.verdict === "prose") {
    return { executed: false, line: `${prefix}: "${command}" ${classification.reason}`, ok: false };
  }
  const fileCheck = testFileArgumentsResolve(executable);
  if (!fileCheck.ok) {
    if ("unparseable" in fileCheck) {
      return { executed: false, ok: true,
        line: `${prefix}: REFUSED ${command} -> cannot check this line: it contains ${fileCheck.unparseable}, `
          + "so the arguments to `tsx --test` are not this command's argv" };
    }
    return { executed: true,
      line: `${prefix}: RAN ${command} -> fail (matched no file: ${fileCheck.missing.join(", ")})`, ok: false };
  }
  const code = run(executable);
  const passed = isPass(code);
  const verb = prefix === "ACCEPTANCE"
    ? (passed ? "pass" : "fail")
    : (passed ? "refused" : "fail (did not refuse)");
  return { executed: true, line: `${prefix}: RAN ${command} -> ${verb} (exit ${code})`, ok: passed };
}

/**
 * Whether a `tsx --test` command's file and glob arguments match anything. A `tsx --test` command can exit 0 when its pattern matches nothing, so the exit code is no proof the tests ran, and the check runs before the command, never from the exit code.
 * It is scoped to `tsx --test`, since treating every argument as a file path would refuse URLs, flags and option values. A trailing `# comment` is stripped for token extraction only, since bash already ignores it when it runs the command.
 * A line this check cannot parse must not make claims about the filesystem: the pipe in a pipeline was once reported as a missing file. The check is asked of the line with a leading `cd <dir> &&` stripped, since that `&&` is allowed; a second `&&` still is refused.
 * Arguments are looked up relative to the `cd` target, since a file that exists only relative to this process is not the file the command runs.
 * @param command the command line as the PR body wrote it
 */
export function testFileArgumentsResolve(command: string): { ok: true; } | { ok: false; missing: string[]; } | { ok: false; unparseable: string; } {
  if (!/\btsx\s+--test\b/.test(command)) return { ok: true };
  const construct = unparseableConstruct(stripLeadingCd(command));
  if (construct) return { ok: false, unparseable: construct };
  const base = leadingCdTarget(command) ?? process.cwd();
  const missing = tsxTestFileArgs(command).filter((pattern) => {
    if (/[*?[{]/.test(pattern)) {
      try {
        return globSync(pattern, { cwd: base }).length === 0;
      } catch {
        return true;
      }
    }
    return !existsSync(resolve(base, pattern));
  });
  return missing.length === 0 ? { ok: true } : { ok: false, missing };
}

/**
 * The shell construct that makes a line's `tsx --test` arguments something other than this command's argv, or null when there is none.
 * The construct is named rather than counted, since "it contains a pipe" sends a reader to the right character, where "cannot parse" does not.
 * This is deliberately not a shell parser: anything outside the list is tokenised as before, since a guard that refuses what it does not recognise would refuse every ordinary command.
 * @param command the command line, after any leading `cd` is stripped
 */
function unparseableConstruct(command: string): string | null {
  const withoutTrailingComment = command.replace(/(?:^|\s)#.*$/, "");
  for (const [pattern, name] of ([
    [/\|\|/, "a `||`"],
    [/&&/, "an `&&`"],
    [/\|/, "a pipe"],
    [/\$\(|`/, "a subshell"],
    [/[<>]/, "a redirection"],
    [/;/, "a `;`"],
  ] as [RegExp, string][])) if (pattern.test(withoutTrailingComment)) return name;
  return null;
}

/**
 * Pure. Never executes anything -- just decides whether this command is this job's to run.
 * A `prose` verdict is for a line that was never a command: its first token is no executable, or a builtin whose exit code can verify nothing. It is checked after the fleet, lab and corpus refusals, since `pnpm run fleet:deploy` has a real executable and must still be refused for the reason already named there.
 * A bare `gh` line is refused by name rather than run into a missing credential, and it is guarded by `capabilities.token`, so a caller that never mentions capabilities keeps its old verdicts.
 * The `mutate` refusal applies only under `Refutation:`, where its inverted exit code would read wrongly; a negated `! pnpm run mutate` already un-inverts it at the shell level, so it is left alone.
 * A header that under-declares is itself a refusal, so the closure check runs first: whatever the header says, the closure is what actually runs.
 * @param command the command line to classify
 * @param options the job's capabilities, the section the line is in, and the command table
 * @param options.commandExists whether a token is an executable, defaulting to the real `$PATH` check
 * @param options.capabilities the job's capabilities, defaulting to `FULL_CAPABILITIES`
 * @param options.section the section the line is in, when it matters
 * @param options.commands the tool's command table, for an `atomaut <command>` script body
 */
export function classifyCommand(command: string,
  { commandExists: exists = commandExists, capabilities = FULL_CAPABILITIES, section, commands }: {
      commandExists?: (token: string) => boolean; capabilities?: JobCapabilities;
      section?: "ACCEPTANCE" | "REFUTATION"; commands?: CommandTable | null;
  } = {}): Classification {
  if (section === "REFUTATION" && MUTATE_PATTERN.test(command) && !/^!\s/.test(command.trim())) {
    return { verdict: "refused",
      reason: "inverts the Refutation: verdict -- mutate's exit 0 means the guard BITES, but Refutation: "
        + "reads success as any NON-ZERO exit (#438), so a guard that did NOT bite (exit 1) would read as "
        + "REFUSED, the passing state. Paste mutate's real output under an unparsed heading instead "
        + "(#504), or move this line to Acceptance: if exit-0-is-good is genuinely what you mean" };
  }
  for (const [pattern, reason] of [...FLEET_LAB_PATTERNS, ...CORPUS_PATTERNS]) {
    if (pattern.test(command)) return { verdict: "refused", reason };
  }
  const noToken = tokenRefusal(command, capabilities, section);
  if (noToken) return noToken;
  const [firstUnmetClosure] = unmetCommandClosureRequirements(command, capabilities, commands);
  if (firstUnmetClosure) {
    return { verdict: "refused",
      reason: `needs \`${firstUnmetClosure.requirement}\`, which this job does not have -- `
        + firstUnmetClosure.message };
  }
  const [firstUnmet] = unmetCommandRequirements(command, capabilities);
  if (firstUnmet) {
    return { verdict: "refused",
      reason: `needs \`${firstUnmet.requirement}\`, which this job does not have -- declared by `
        + firstUnmet.files.join(", ") };
  }
  const token = firstRealToken(command);
  if (!token) {
    return { verdict: "prose", reason: "is not a command (the line is empty)" };
  }
  return proseFirstToken(token, exists) ?? { verdict: "runnable" };
}

/**
 * The closure counterpart to `unmetCommandRequirements`: it reads what the run actually executes, so a test file with no `// requires:` header is refused the same way as one that declared it.
 * Operational scripts join the test files here only, since they carry no `// requires:` header for `unmetCommandRequirements` to read.
 * A whole-suite command stops at the first unmet file, since `classifyCommand` prints only one refusal, while a named command reports every file it names.
 * @param command the acceptance line whose run's closure is checked
 * @param capabilities the job's capabilities the closure's file requirements are judged against
 * @param commands the tool's command table, for an `atomaut <command>` script body
 */
export function unmetCommandClosureRequirements(command: string, capabilities: JobCapabilities, commands: CommandTable | null = commandTable()): { requirement: string; message: string; }[] {
  const out: { requirement: string; message: string; }[] = [];
  for (const fileArg of [...testFilesRunBy(command), ...operationalScriptEntries(command, commands)]) {
    out.push(...namedFileRequirements(fileArg, capabilities));
    if (out.length > 0 && runsTheWholeSuite(command)) break;
  }
  return out;
}

function namedFileRequirements(fileArg: string, capabilities: JobCapabilities): ReturnType<typeof unmetClosureRequirements> {
  return !/[*?[{]/.test(fileArg) && isFile(fileArg) ? unmetClosureRequirements(fileArg, capabilities) : [];
}

/**
 * Why a line's first token cannot be a check, or null when it can. It is split out of `classifyCommand`, which had reached the complexity ceiling.
 * @param token the line's first token
 * @param exists whether a token is an executable
 */
function proseFirstToken(token: string, exists: (token: string) => boolean): Classification | null {
  const bareToken = token.replace(/^['"]|['"]$/g, "");
  if (UNVERIFIABLE_BUILTINS.has(bareToken)) {
    return { verdict: "prose",
      reason: `cannot verify anything -- \`${bareToken}\`'s exit code says nothing about whether the `
        + "claim in this line is true" };
  }
  if (SHELL_BLOCK_KEYWORDS.has(bareToken)) {
    return { verdict: "prose",
      reason: `starts a shell block: \`${bareToken}\` is a shell keyword, not an executable, so this line is an `
        + "incomplete command on its own -- an Acceptance line is read one command at a time, and a block "
        + "spanning lines is not joined. Put it in a script, or in one `bash -c '...'` line" };
  }
  if (!exists(token)) {
    return { verdict: "prose", reason: `is not a command (no executable "${token}")` };
  }
  return null;
}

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
 * The `Closes: none` form. It needs a reason: `Closes: none` with none is malformed, never folded into the opt-out, the same rule `extractSection` applies to `Acceptance:`.
 */
const CLOSES_NONE_PATTERN = new RegExp(`\\b${CLOSES_FIELD}:\\s*none\\b([^\\n]*)`, "i");
/**
 * A row can be named across repositories as `owner/repo#7`, the form a layer repository's pull request uses. The qualifier is `owner/name` exactly, and nothing else is one: `owner#7`, `owner/#7`, `a/b/c#7` and `owner/repo#` stay malformed.
 */
const REPO_QUALIFIER = "[A-Za-z0-9_.-]+\\/[A-Za-z0-9_.-]+";
const CLOSES_REF = `(?:${REPO_QUALIFIER})?#\\d+`;
const CLOSES_LIST_PATTERN = new RegExp(`\\b${CLOSES_FIELD}:?\\s*(${CLOSES_REF}(?:\\s*(?:,|and)\\s*${CLOSES_REF})*)`, "i");
const CLOSES_REF_GLOBAL = new RegExp(`(?:(${REPO_QUALIFIER}))?#(\\d+)`, "g");
/**
 * What follows a list the pattern stopped at, when it holds a `#` the pattern could not read: a reference the author tried and got wrong, which must not be dropped silently. Prose after a comma has no `#` and is left alone.
 */
const CLOSES_UNREAD_TAIL = /^\s*(?:,|and)\s*([A-Za-z0-9_./-]*#\S*)/i;
/**
 * Global, since each `Closes` line is a second, independent match of the same pattern and the walk must never stop at the first.
 */
const CLOSES_LIST_PATTERN_GLOBAL = new RegExp(CLOSES_LIST_PATTERN.source, `${CLOSES_LIST_PATTERN.flags}g`);
const CLOSES_MENTIONED_PATTERN = new RegExp(`\\b${CLOSES_FIELD}\\b`, "i");

/**
 * The `closes` report CI runs: a row's declaration, or a ticket's. CI holds no tracker, so it accepts any ticket-shaped name with the tracker's default words. `extractClosesDeclaration` is not changed, since the readers that close GitHub rows must still see a ticket's name as no row.
 * @param body the pull request's body text, or null or undefined when it was not read
 */
export function ciClosesReport(body: string | null | undefined): { ok: boolean; line: string; } {
  const row = closesDeclarationReport(body);
  if (row.ok && !row.line.startsWith("CLOSES: NONE")) return row;
  const ticket = namedTicketClosesReport(body ?? "", DEFAULT_KEYWORDS);
  return ticket === null ? row : { ok: ticket.ok, line: ticket.lines.join(" ") };
}

/**
 * `ok` is false on both MISSING and MALFORMED, since both mean this job cannot tell what the PR closes, and a job that fails on one but not the other invites the vaguer of the two. A row is never inferred from a branch name or a title: a wrong guess closes the wrong issue, and a wrongly closed row is worse than an open one.
 * @param body the pull request's body text, or null or undefined when it was not read
 */
export function closesDeclarationReport(body: string | null | undefined): { ok: boolean; line: string; } {
  const declaration = extractClosesDeclaration(body);
  if (declaration.kind === "missing") {
    return { ok: false,
      line: "CLOSES: MISSING -- no `Closes #N` or `Closes: none — <reason>` declaration" };
  }
  if (declaration.kind === "malformed") {
    return { ok: false, line: `CLOSES: MALFORMED -- ${declaration.detail}` };
  }
  if (declaration.kind === "none") {
    return { ok: true, line: `CLOSES: NONE -> ${declaration.reason}` };
  }
  const named = (declaration.references ?? []).map((reference) => `${reference.repo ?? ""}#${reference.number}`);
  return { ok: true, line: declaration.references ? `CLOSES: ${named.join(", ")}` : `CLOSES: #${declaration.numbers.join(", #")}` };
}

/**
 * Pure. Never infers a row from anything but the words the author wrote. A `Closes` that is present but unreadable is malformed, not missing, since a check that cannot tell "wrote something wrong" from "wrote nothing" cannot tell an author who tried from one who never noticed the field.
 * @param body the pull request's body text, or null or undefined when it was not read
 */
export function extractClosesDeclaration(body: string | null | undefined): ClosesDeclaration {
  const text = body ?? "";
  const noneMatch = CLOSES_NONE_PATTERN.exec(text);
  if (noneMatch) {
    const reason = noneMatch[1].replace(/^[\s:—-]+/, "").trim();
    return reason.length > 0
      ? { kind: "none", reason }
      : { kind: "malformed", detail: "`Closes: none` names no reason" };
  }
  const listMatches = [...text.matchAll(CLOSES_LIST_PATTERN_GLOBAL)];
  if (listMatches.length > 0) return listedClosesDeclaration(text, listMatches);
  if (CLOSES_MENTIONED_PATTERN.test(text)) {
    return { kind: "malformed",
      detail: "mentions \"Closes\" but names no `#<number>` and no `none — <reason>` opt-out" };
  }
  return { kind: "missing" };
}

/**
 * The declaration of a body that names rows. `references` appears only when a repository was named, so a body of bare rows returns exactly what it always did.
 * @param text the pull request's body text
 * @param listMatches every `Closes` match in the text
 */
function listedClosesDeclaration(text: string, listMatches: RegExpExecArray[]): ClosesDeclaration {
  const unread = listMatches.map((match) => CLOSES_UNREAD_TAIL.exec(text.slice(match.index + match[0].length))?.[1]);
  const first = unread.find((token) => token !== undefined);
  if (first !== undefined) return { kind: "malformed", detail: `\`${first}\` is not a row reference: write \`#<number>\` or \`owner/repo#<number>\`` };
  const references = listMatches.flatMap((match) =>
    [...match[1].matchAll(CLOSES_REF_GLOBAL)].map((m) => ({ repo: m[1] ?? null, number: Number(m[2]) })));
  const numbers = references.map((reference) => reference.number);
  return references.some((reference) => reference.repo !== null) ? { kind: "closes", numbers, references } : { kind: "closes", numbers };
}

const MUTATION_FILES_NAMED = 3;
const MERGE_PARENTS = 2;
const TEST_FILE_PATTERN = /(?:\.test\.(?:ts|tsx|mjs|cjs|js)|(?:^|\/)test_[^/]+\.py|_test\.py)$/;

/**
 * `added` is the subset the pull request adds (git's `A`, not `M` or `C`), since CI reads an Acceptance only from added files. A caller that predates it leaves it off, and the body is read as the fallback.
 */
export type DiffReading = { ok: true, files: string[], added?: string[] } | { ok: false, why: string };

/**
 * A missing record is printed, not failing: the line checks only that it exists, never that a mutant ran, so failing it failed pull requests on paperwork. A diff that cannot be read is UNCHECKED rather than a failure, since a job red on a git hiccup blocks the queue for a reason no author can fix. A duplicate header fails, since it is a malformed body, not an omission. The diff is read from git, not the body, because a body is the author's own claim about what changed. This job never runs a `Mutation:` command, so it can say only that the line exists, never that a mutant ran. An inline placeholder comment is the template's own, not a record.
 * @param given the pull request's body and its diff reading
 * @param given.body the pull request's body text, or null or undefined when it was not read
 * @param given.diff the files the diff changes, or why it could not be read
 */
export function mutationRecordReport({ body, diff }: { body: string | null | undefined; diff: DiffReading; }): { ok: boolean; line: string; } {
  if (!diff.ok) {
    return { ok: true, line: `MUTATION: UNCHECKED -- could not read the diff (${diff.why}); `
      + "a PR that changes a test still owes a `Mutation:` record" };
  }
  const tests = testFilesAmong(diff.files);
  if (tests.length === 0) return { ok: true, line: "MUTATION: NOT REQUIRED -- no test file in the diff" };
  const section = extractMutationSection(body);
  if (section.kind === "none") return { ok: true, line: `MUTATION: NONE -> ${section.reason}` };
  if (section.kind === "commands" && section.commands.some((line) => line.replace(/<!--.*?-->/g, "").trim())) {
    return { ok: true, line: `MUTATION: RECORDED (${tests.length} test file(s) in the diff)` };
  }
  if (section.kind === "duplicate") {
    return { ok: false, line: "MUTATION: DUPLICATE -- more than one `Mutation:` header; keep one" };
  }
  const named = tests.slice(0, MUTATION_FILES_NAMED);
  return { ok: true, line: `MUTATION: MISSING (printed, not failing) -- the diff changes ${tests.length} test file(s) (`
    + `${named.join(", ")}${tests.length > named.length ? ", ..." : ""}) and the body carries no `
    + "`Mutation:` record. Optional: write what you broke and that the test went red (`pnpm run mutate` makes it "
    + "cheap), or `Mutation: none -- <reason>`. CI posts the survivors of a machine-chosen mutant set as a comment" };
}

/**
 * Pure. Which of these repo-relative paths are test files -- the ones a `Mutation:` record is owed for.
 * @param paths the repo-relative paths the diff changes
 */
export function testFilesAmong(paths: string[]): string[] {
  return paths.filter((path) => TEST_FILE_PATTERN.test(path));
}

/**
 * The `Mutation:` section, read by the one section parser. The reader is for `pr-open.ts`, which runs the mutation on the author's machine, where the objection to executing it on a shared runner does not apply. A reasonless `none` reads as MISSING, so "nobody wrote one" and "deliberately none" stay different states.
 * @param body the pull request's body text, or null or undefined when it was not read
 */
export function extractMutationSection(body: string | null | undefined): Section {
  return extractSection("Mutation", body);
}

/**
 * The heading form only, outside HTML comments: a bare `Measured:` line is a claim, not a declaration, and the template's own guidance comment names the heading and must not count.
 */
const MEASURED_HEADING = /^\s*#{1,6}\s*Measured\s*(?:[:\u2014\u2013-].*)?$/i;
const ANY_HEADING = /^\s*#{1,6}\s+\S/;
const FENCE_LINE = /^\s*```/;
const PROMPTED_COMMAND = /^\s*\$\s+\S/;
const UNPROMPTED_COMMAND = /^\s*(?:pnpm|npx|npm|node|git|gh|grep|rg|sed|awk|cat|ls|find|python3?|bash|sh|wc)\b/;

/**
 * A number in a PR body is read only under a declared `## Measured` section, since a machine cannot find "the numbers" in prose, and a scan that guessed would refuse honest bodies and miss dishonest ones. The absence of the section is not a refusal, since it is the reviewer's cue that the body claims no measurement. It removes the defect of a figure with no run beside it, and certifies no more: it cannot tell a pasted run from an invented pair.
 * @param body the pull request's body text, or null or undefined when it was not read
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
 * Does one of the section's fenced blocks hold a command with something it printed directly beneath? The shape is the Open-check rule of `row-file.ts`, copied rather than imported, since importing it would drag the board machinery into a job that must stay a plain parser.
 * @param section the lines of one `## Measured` section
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
 * The body of every `## Measured` heading, each up to the next heading outside a fence, since a `# comment` line inside a fenced block is shell text, not a heading.
 * @param body the pull request's body text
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

function openedSection(line: string, sections: string[][]): string[] | null {
  if (!MEASURED_HEADING.test(line)) return null;
  const section: string[] = [];
  sections.push(section);
  return section;
}

/** The files a repository's merge flow starts with (A11-291): the arm bot of the public repositories' flow, and the merge bot of a private repository's, which has no ruleset to arm for. A pull request that ADDS one installs the repository's first merge flow. */
export const FIRST_FLOW_FILE = ".github/workflows/auto-arm.yml";
export const FIRST_FLOW_FILES: readonly string[] = [FIRST_FLOW_FILE, ".github/workflows/merge-bot.yml"];

/** The line a body carries to say a person merges it: `Needs a person to merge: <why>`, on a line of its own. */
const NEEDS_A_PERSON_LINE = /^Needs a person to merge:[ \t]*\S/m;

/**
 * THE VERDICT for a merge flow's first install (A11-291). A pull request that ADDS `.github/workflows/auto-arm.yml` or `.github/workflows/merge-bot.yml` gives a repository its first arm bot or merge bot, so nothing can merge it: a person does, and approved pull
 * requests sat for a day with the board calling them "Awaiting review" (a11ign/plugin#10). Its body says so on a line of its own, `Needs a person to merge: <why>`, and the board's card says it the day the pull request is approved. A pull request that adds no such
 * file owes nothing, and a diff this job could not read, or that does not say which files it added, is named as unchecked and does not fail.
 * @param given the pull request's body and its diff reading
 * @param given.body the pull request's body text, or null or undefined when it was not read
 * @param given.diff the files the diff changes, or why it could not be read
 */
export function firstMergeFlowReport({ body, diff }: { body: string | null | undefined; diff: DiffReading; }): { ok: boolean; line: string; } {
  if (!diff.ok) return { ok: true, line: `FIRST-FLOW: UNCHECKED -- could not read the diff (${diff.why}); a pull request that adds ${FIRST_FLOW_FILES.join(" or ")} owes a \`Needs a person to merge:\` line` };
  if (diff.added === undefined) return { ok: true, line: "FIRST-FLOW: UNCHECKED -- the diff does not say which files it adds" };
  const added = FIRST_FLOW_FILES.find((file) => diff.added?.includes(file));
  if (added === undefined) return { ok: true, line: `FIRST-FLOW: NOT REQUIRED -- the diff adds no ${FIRST_FLOW_FILES.join(" or ")}` };
  return NEEDS_A_PERSON_LINE.test(body ?? "") ? { ok: true, line: "FIRST-FLOW: DECLARED -- the body says a person merges it" }
    : { ok: false, line: `FIRST-FLOW: MISSING -- this pull request adds ${added}, the repository's first merge flow, so no bot exists to merge it. Its body says so on a line of its own: \`Needs a person to merge: <why>\`` };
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
  { name: "acceptance", report: (input) => {
    const source = acceptanceSourceOf(input);
    const named = sourceLine(source);
    const text = sectionsTextOf(source);
    if (text === null) return { ok: false, lines: [`ACCEPTANCE: DUPLICATE -- ${named}; a pull request adds ONE acceptance file`] };
    const primary = primaryCheckoutCdReason(text, "ACCEPTANCE");
    if (primary) return { ok: false, lines: [named, primary] };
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
 * The same, for a caller that holds only the body: the public entry for the workflow's own reads of the sections (`hasFullHistoryDeclaration`), which must come from the same text the commands do. Reads the checkout at `cwd`.
 * @param body the pull request's body text
 * @param cwd the checkout the diff and the files are read from
 * @param author the pull request's author, when known
 * @param extra fields laid over the input built from the checkout
 */
export function acceptanceSourceOfThisPullRequest(body: string, cwd: string = process.cwd(), author?: string, extra: Partial<BodyReportInput> = {}): AcceptanceSource {
  return acceptanceSourceOf(thisPullRequestInput(body, cwd, author, extra));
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
 * The input a report run over this pull request is handed: its diff and files read from the checkout at `cwd`, with `extra` laid over it.
 * @param body the pull request's body text
 * @param cwd the checkout the diff and the files are read from
 * @param author the pull request's author, when known
 * @param extra fields laid over the input built from the checkout
 */
export function thisPullRequestInput(body: string, cwd: string, author?: string, extra: Partial<BodyReportInput> = {}): BodyReportInput {
  return { body, run: () => 0, diff: changedFilesOfThisPullRequest(cwd), readFile: (path) => readFileSync(join(cwd, path), "utf8"), author, ...extra };
}

/**
 * The files THIS pull request adds or changes, read from the merge commit `actions/checkout` builds for a
 * `pull_request` event: its first parent is the base, so `HEAD^1..HEAD` is the PR's own diff and not
 * whatever the base did since. The checkout is depth 1, so the parent is fetched when it is missing. A HEAD that is not
 * a merge commit would show only its LAST commit and under-read the PR, so it is UNREADABLE, not guessed at.
 * Deleted files are excluded: there is no test left to owe a mutant.
 * @param cwd the checkout the merge commit is read from
 */
export function changedFilesOfThisPullRequest(cwd: string = process.cwd()): DiffReading {
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8", env: sandboxGitEnv() });
  try {
    return mergeCommitDiff(git, cwd);
  } catch (error) {
    return { ok: false, why: `git said: ${(error as Error).message.split("\n")[0]}` };
  }
}

/**
 * Reads the files a merge commit changes. A depth-1 checkout has cut HEAD's parents off, so one more level is fetched only when they are missing. A merge commit that has lost its parents is a superseded one that GitHub's merge ref still names, so the reader says to re-push or update the branch.
 * @param git runs a git command in the checkout and returns its output
 * @param cwd the checkout the merge commit is read from
 */
function mergeCommitDiff(git: (...args: string[]) => string, cwd: string): DiffReading {
  const parentCount = () => git("rev-list", "--parents", "-n", "1", "HEAD").trim().split(/\s+/).length - 1;
  if (parentCount() < MERGE_PARENTS) git("fetch", "--deepen=1", "origin");
  if (parentCount() < MERGE_PARENTS) return { ok: false, why: "the merge commit this run checked out is not a parent-bearing merge: re-push or update the branch; a rerun reuses it" };
  const files = changedFiles(["--diff-filter=ACMR", "HEAD^1", "HEAD"], { repoRoot: cwd });
  return { ok: true, files, added: changedFiles(["--diff-filter=A", "HEAD^1", "HEAD"], { repoRoot: cwd }) };
}

/**
 * What the CLI entry hands the reports: the body from `PR_BODY` and the author from `PR_AUTHOR` (`prAuthorFromEnv`), the rest from `env` and the
 * checkout at `cwd`. `main` is this and a print, so a test reads the whole wiring without spawning it.
 */
export function ciInputOf(env: NodeJS.ProcessEnv, cwd: string = process.cwd()): BodyReportInput {
  return thisPullRequestInput(env.PR_BODY ?? "", cwd, prAuthorFromEnv(env), { run: runForReal, rowLabels: rowLabelsFromEnv(env) });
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
