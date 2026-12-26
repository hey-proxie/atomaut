/**
 * The verdict a command line gets before it runs: whether it is this job's to run, whether the test files a `tsx --test` line names exist, and which closure requirements it cannot meet.
 */
import { stripLeadingCd, isExecutableOnPath, FULL_CAPABILITIES, MUTATE_PATTERN, FLEET_LAB_PATTERNS, CORPUS_PATTERNS, tokenRefusal, firstRealToken, unmetClosureRequirements, unmetScriptRequirements, isFile, UNVERIFIABLE_BUILTINS, SHELL_BLOCK_KEYWORDS } from "../command-classes-and-declarations.ts";
import type { JobCapabilities, Classification } from "../command-classes-and-declarations.ts";
import { leadingCdTarget, unmetCommandRequirements, commandTable, testFilesRunBy, operationalScriptEntries, runsTheWholeSuite, tsxTestFileArguments } from "../suite-and-checkout-commands.ts";
import { globSync, existsSync } from "node:fs";
import type { UnmetClosureRequirement } from "../command-classes-and-declarations.types.ts";
import type { CommandTable } from "../suite-and-checkout-commands/script-entries-and-command-table.types.ts";
import type { ClassifyOptions, ExecutableCheck, FileArgumentCheck } from "./command-line-checks.types.ts";
import { resolve } from "node:path";

/**
 * Whether a `tsx --test` command's file and glob arguments match anything. A `tsx --test` command can exit 0 when its pattern matches nothing, so the exit code is no proof the tests ran, and the check runs before the command, never from the exit code.
 * It is scoped to `tsx --test`, since treating every argument as a file path would refuse URLs, flags and option values. A trailing `# comment` is stripped for token extraction only, since bash already ignores it when it runs the command.
 * A line this check cannot parse must not make claims about the filesystem: the pipe in a pipeline was once reported as a missing file. The check is asked of the line with a leading `cd <dir> &&` stripped, since that `&&` is allowed; a second `&&` still is refused.
 * Arguments are looked up relative to the `cd` target, since a file that exists only relative to this process is not the file the command runs.
 * @param command the command line as the PR body wrote it
 */
export function testFileArgumentsResolve(command: string): FileArgumentCheck {
  if (!/\btsx\s+--test\b/.test(command)) return { ok: true };
  const construct = unparseableConstruct(stripLeadingCd(command));
  if (construct) return { ok: false, unparseable: construct };
  const base = leadingCdTarget(command) ?? process.cwd();
  const missing = tsxTestFileArguments(command).filter((pattern) => isMissingFileArgument(pattern, base));
  return missing.length === 0 ? { ok: true } : { ok: false, missing };
}

function isMissingFileArgument(pattern: string, base: string): boolean {
  if (/[*?[{]/.test(pattern)) return doesGlobMatchNothing(pattern, base);
  return !existsSync(resolve(base, pattern));
}

function doesGlobMatchNothing(pattern: string, base: string): boolean {
  try {
    return globSync(pattern, { cwd: base }).length === 0;
  } catch {
    return true;
  }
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
  { commandExists: isExecutable = isExecutableOnPath, capabilities = FULL_CAPABILITIES, section, commands }: ClassifyOptions = {}): Classification {
  return mutateRefusal(command, section)
    ?? fleetOrCorpusRefusal(command)
    ?? tokenRefusal(command, capabilities, section)
    ?? unmetClosureRefusal(command, capabilities, commands)
    ?? unmetRequirementRefusal(command, capabilities)
    ?? firstWordClassification(command, isExecutable);
}

const MUTATE_REFUTATION_REASON = "inverts the Refutation: verdict -- mutate's exit 0 means the guard BITES, but Refutation: "
  + "reads success as any NON-ZERO exit (#438), so a guard that did NOT bite (exit 1) would read as "
  + "REFUSED, the passing state. Paste mutate's real output under an unparsed heading instead "
  + "(#504), or move this line to Acceptance: if exit-0-is-good is genuinely what you mean";

function mutateRefusal(command: string, section: "ACCEPTANCE" | "REFUTATION" | undefined): Classification | null {
  if (section === "REFUTATION" && MUTATE_PATTERN.test(command) && !/^!\s/.test(command.trim())) {
    return { verdict: "refused", reason: MUTATE_REFUTATION_REASON };
  }
  return null;
}

function fleetOrCorpusRefusal(command: string): Classification | null {
  for (const [pattern, reason] of [...FLEET_LAB_PATTERNS, ...CORPUS_PATTERNS]) {
    if (pattern.test(command)) return { verdict: "refused", reason };
  }
  return null;
}

function unmetClosureRefusal(command: string, capabilities: JobCapabilities, commands: CommandTable | undefined): Classification | null {
  const [firstUnmetClosure] = unmetCommandClosureRequirements(command, capabilities, commands);
  if (!firstUnmetClosure) return null;
  return { verdict: "refused",
    reason: `needs \`${firstUnmetClosure.requirement}\`, which this job does not have -- `
      + firstUnmetClosure.message };
}

function unmetRequirementRefusal(command: string, capabilities: JobCapabilities): Classification | null {
  const [firstUnmet] = unmetCommandRequirements(command, capabilities);
  if (!firstUnmet) return null;
  return { verdict: "refused",
    reason: `needs \`${firstUnmet.requirement}\`, which this job does not have -- declared by `
      + firstUnmet.files.join(", ") };
}

function firstWordClassification(command: string, isExecutable: ExecutableCheck): Classification {
  const token = firstRealToken(command);
  if (!token) return { verdict: "prose", reason: "is not a command (the line is empty)" };
  return proseFirstToken(token, isExecutable) ?? { verdict: "runnable" };
}

/**
 * The closure counterpart to `unmetCommandRequirements`: it reads what the run actually executes, so a test file with no `// requires:` header is refused the same way as one that declared it.
 * Operational scripts join the test files here only, since they carry no `// requires:` header for `unmetCommandRequirements` to read.
 * A whole-suite command stops at the first unmet file, since `classifyCommand` prints only one refusal, while a named command reports every file it names.
 * @param command the acceptance line whose run's closure is checked
 * @param capabilities the job's capabilities the closure's file requirements are judged against
 * @param commands the tool's command table, for an `atomaut <command>` script body
 */
export function unmetCommandClosureRequirements(command: string, capabilities: JobCapabilities, commands: CommandTable | null = commandTable()): UnmetClosureRequirement[] {
  const out: UnmetClosureRequirement[] = [];
  for (const testFile of testFilesRunBy(command)) {
    if (isWalkableFile(testFile)) out.push(...unmetClosureRequirements(testFile, capabilities));
    if (out.length > 0 && runsTheWholeSuite(command)) return out;
  }
  const programs = operationalScriptEntries(command, commands).filter((program) => isWalkableFile(program));
  return [...out, ...programs.flatMap((program) => unmetScriptRequirements(program, capabilities))];
}

function isWalkableFile(path: string): boolean {
  return !/[*?[{]/.test(path) && isFile(path);
}

/**
 * Why a line's first token cannot be a check, or null when it can. It is split out of `classifyCommand`, which had reached the complexity ceiling.
 * @param token the line's first token
 * @param isExecutable whether a token is an executable
 */
function proseFirstToken(token: string, isExecutable: ExecutableCheck): Classification | null {
  const bareToken = token.replaceAll(/^['"]|['"]$/g, "");
  return unverifiableBuiltinProse(bareToken) ?? shellBlockKeywordProse(bareToken) ?? unknownExecutableProse(token, isExecutable);
}

function unverifiableBuiltinProse(bareToken: string): Classification | null {
  if (!UNVERIFIABLE_BUILTINS.has(bareToken)) return null;
  return { verdict: "prose",
    reason: `cannot verify anything -- \`${bareToken}\`'s exit code says nothing about whether the `
      + "claim in this line is true" };
}

function shellBlockKeywordProse(bareToken: string): Classification | null {
  if (!SHELL_BLOCK_KEYWORDS.has(bareToken)) return null;
  return { verdict: "prose",
    reason: `starts a shell block: \`${bareToken}\` is a shell keyword, not an executable, so this line is an `
      + "incomplete command on its own -- an Acceptance line is read one command at a time, and a block "
      + "spanning lines is not joined. Put it in a script, or in one `bash -c '...'` line" };
}

function unknownExecutableProse(token: string, isExecutable: ExecutableCheck): Classification | null {
  if (isExecutable(token)) return null;
  return { verdict: "prose", reason: `is not a command (no executable "${token}")` };
}
