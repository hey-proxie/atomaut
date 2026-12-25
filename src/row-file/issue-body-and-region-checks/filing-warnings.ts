/**
 * The warnings a row's filing prints beside its refusals: each one reads the body, says what it found, and leaves the decision to the author.
 */
import { statSync } from "node:fs";
import { extractAcceptanceSection } from "../../acceptance-commands/suite-and-checkout-commands.ts";
import { classifyCommand } from "../../acceptance-commands/acceptance-report-and-closure.ts";
import { jobCapabilities, unmetClosureRequirements, type JobCapabilities } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { waitingLanguageWarning } from "../../row-claim/waiting-language-rule.ts";
import type { MalformedAcceptanceSeams, RegionClosureSeams } from "./filing-warnings.types.ts";
import { declaredRegionFiles, directoryReservations, extractLabeledSection, slashlessDirectoryEntries, unrecognisedRegionPaths } from "../../specs/region-paths.ts";
import { ACCEPTANCE_FIELD } from "../../project/project-vocabulary.ts";

/** A source file the closure walk can read; a `.md` or `.json` Region entry has no import closure. */
const WALKABLE_SOURCE = /\.(?:mjs|cjs|js|ts|tsx)$/;

/**
 * A test declares its `no-token` exit in its own header, which a Region walk cannot see, so a `token` charge on an entry script is the walk missing that exit. `corpus` and `history` have no such exit, so they stay in the warning.
 */
const TEST_DECLARABLE = "token";

/** A command that RUNS tests: `tsx --test`, an rstest run, or one that names a test file. */
const TEST_COMMAND = /\btsx\s+--test\b|\brstest\b|\.(?:test|spec)\.[cm]?[jt]sx?\b/;

/**
 * A count needs a RESULT word beside it (`0 failed`, `pass`, a commit) so "adds 3 tests" is not a reading. Not `tests: 0`: a zero-match run is a condition, and zero cannot rot.
 */
const QUOTED_COUNT_SPELLINGS = [
  /\b\d+\s+(?:tests?|specs?)\b[^\n]{0,60}?(?:\b0\s+fail|\bpass|\bgreen\b|\bmeasured\b|\b(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b)/i,
  /\b\d+\s+pass(?:ed)?\s*\/\s*\d+\s+fail/i,
  /\b\d+\s*\/\s*0\b(?!\.\d)/,
  /\btests:\s*[1-9]\d*\b/,
];

/** The sentence a body carries when it tells the builder its numbers are readings. */
const REMEASURE_INSTRUCTION = /\bre-?measure\b|\breading at a (?:named )?commit\b/i;

/** Enough of a prose line for the filer to find it; a whole paragraph would bury the sentence around it. */
const QUOTED_LINE_LIMIT = 80;

/**
 * Every warning a filing carries, in the order they print. Warnings, never refusals -- the author sees them
 * while they still have the body in front of them, which is the only moment each is cheap to act on. Pulled
 * out of `createIssue` so a seventh is one line here and not another branch there.
 * @param body the row's body
 * @param argv the filing command's arguments
 */
export function filingWarnings(body: string, argv: string[]): string[] {
  return [unrecognisedRegionWarning(body), directoryRegionWarning(body), slashlessDirectoryWarning(body),
    waitingLanguageWarning(body, argv), regionClosureWarning(body), quotedTestCountWarning(body),
    malformedAcceptanceCommandWarning(body)].filter((warning) => warning !== null && warning !== undefined);
}

/**
 * An Acceptance line that is prose but that the parser reads as a command. `classifyCommand` is the decider CI asks, so this asks it too, at the moment the filer can add one blank line.
 * A WARNING: a `prose` verdict depends on which executables exist on the filer's PATH, so refusing on it would make filing depend on the machine.
 * @param body the row's body
 * @param [deps] the seams the check is read with; absent, the real ones
 * @param deps.classify the decider of what is a command, the one CI uses
 */
export function malformedAcceptanceCommandWarning(body: string, { classify = classifyCommand }: MalformedAcceptanceSeams = {}): string | null {
  const section = extractAcceptanceSection(body);
  if (section.kind !== "commands") return null;
  const capabilities = jobCapabilities(body);
  const prose = section.commands.filter((command) => !doesNameAPath(command)
    && classify(command, { capabilities }).verdict === "prose");
  if (prose.length === 0) return null;
  const raw = extractLabeledSection(body, ACCEPTANCE_FIELD) ?? "";
  return proseCommandWarning(prose, prose.filter((line) => isGluedToClosingFence(raw, line)));
}

function proseCommandWarning(prose: string[], glued: string[]): string {
  const quoted = prose.map((line) => `\`${line.slice(0, QUOTED_LINE_LIMIT)}\``).join(", ");
  const remedy = glued.length > 0
    ? `${glued.length} of them sit directly under the closing fence with no blank line, so the parser absorbed `
      + "them into the block: add ONE blank line after the closing ```."
    : "Put the command in a fenced block directly under `## Acceptance`, and any prose after a blank line.";
  return `WARNING -- the \`## Acceptance\` section yields ${prose.length} line(s) CI's acceptance parser reads `
    + `as a command that is not one: ${quoted}. ${remedy}`;
}

/**
 * Whether a line of the Acceptance section sits directly under a closing fence, with no blank line between: the cause `commandLinesAfter` turns into a "command". Odd fence ordinal = the closing one.
 * @param section the Acceptance section's text
 * @param line the paragraph line being looked for
 */
function isGluedToClosingFence(section: string, line: string): boolean {
  const lines = section.split(/\r\n|\r|\n/);
  const at = lines.findIndex((candidate) => candidate.trim() === line);
  if (at < 1 || !lines[at - 1].trimStart().startsWith("```")) return false;
  const fencesBefore = lines.slice(0, at - 1).filter((earlierLine) => earlierLine.trimStart().startsWith("```")).length;
  return fencesBefore % 2 === 1;
}

/**
 * A command whose first real token is a path (`.venv/bin/pytest`, `./scripts/x.sh`). `classifyCommand` calls one `prose` when the file is not executable in this checkout, and a venv or a script a CI job creates is absent from the filer's.
 * @param command the command line
 */
function doesNameAPath(command: string): boolean {
  const first = command.trim().split(/\s+/).find((token) => !/^[A-Za-z_]\w*=/.test(token));
  return first !== undefined && first.includes("/");
}

/**
 * A count quoted in an Acceptance is a reading at a named commit, never a requirement. Naming the ref is necessary and not sufficient, since the builder necessarily reads at another commit, so the body must also say that they re-measure.
 * A count is sometimes honest context, so a body that carries that sentence is silent, and only a count beside a RESULT word is read (`QUOTED_COUNT_SPELLINGS`).
 * @param body the row's body
 */
export function quotedTestCountWarning(body: string): string | null {
  const section = extractLabeledSection(body, ACCEPTANCE_FIELD);
  if (section === null || REMEASURE_INSTRUCTION.test(body)) return null;
  const quoted = QUOTED_COUNT_SPELLINGS.map((spelling) => spelling.exec(section)).find((hit) => hit !== null);
  if (!quoted) return null;
  return `WARNING -- the \`## Acceptance\` section quotes a test count (\`${quoted[0].trim()}\`) and the body `
    + "nowhere tells the builder to re-measure it. A count is a reading at a named commit, and the builder "
    + "reads at a different one, so a mismatch reads as 'my branch is wrong' when it is 'the file grew'. "
    + "Add: **THE NUMBER IS A READING AT A NAMED COMMIT, NOT A REQUIREMENT -- RE-MEASURE AT YOUR OWN BRANCH "
    + "POINT BEFORE YOU CHANGE ANYTHING; what must rise is YOUR pre-change reading.**";
}

/**
 * A Region file whose import closure needs a capability the Acceptance job lacks is said at filing, while the Region can still change. The closure walk cannot be run on the Acceptance command at filing, because that names a test not yet written, and a walk of a missing path returns `[]`, which reads as "needs nothing". So this walks the Region's own files, which exist.
 * A file that is absent is reported as unread, never as clean, so the warning stays loud in the case it was written for. It is a warning, not a refusal, because a fleet-gated row legitimately declares an Acceptance meant for the lab; and it is scoped to a test Acceptance, the only kind `pr-open`'s closure walk charges.
 * @param body the row's body
 * @param [deps] the seams the walk is read with; absent, the real ones
 * @param deps.exists whether a Region file is in this checkout
 * @param deps.walk the closure walk, which reports what a file's imports need
 */
export function regionClosureWarning(body: string, { exists = isReadable, walk = unmetClosureRequirements }: RegionClosureSeams = {}): string | null {
  if (!doesAcceptanceRunATest(body)) return null;
  const files = (declaredRegionFiles(body) ?? []).filter((file) => WALKABLE_SOURCE.test(file));
  const capabilities = jobCapabilities(body);
  const unread = files.filter((file) => !exists(file));
  const charges = closureCharges(files.filter((file) => exists(file)), capabilities, walk);
  if (charges.length === 0 && unread.length === 0) return null;
  return [chargeWarning(charges), unreadWarning(unread)].filter((text) => text !== "").join(" ");
}

function doesAcceptanceRunATest(body: string): boolean {
  const section = extractAcceptanceSection(body);
  return section.kind === "commands" && section.commands.some((command) => TEST_COMMAND.test(command));
}

function closureCharges(readable: string[], capabilities: JobCapabilities, walk: typeof unmetClosureRequirements): string[] {
  return readable.flatMap((file) => walk(file, capabilities)
    .filter((hit) => hit.requirement !== TEST_DECLARABLE)
    .map((hit) => `${file}: needs \`${hit.requirement}\`, which this job does not have -- ${hit.message}`));
}

function chargeWarning(charges: string[]): string {
  if (charges.length === 0) return "";
  return `WARNING -- the \`## Region\` names source file(s) whose `
    + `import closure needs a capability the acceptance job lacks, and this row's Acceptance `
    + `runs tests: ${charges.join("; ")}. \`pr-open\` will refuse a test command that reaches it. Keep what the `
    + "test imports out of that closure (a `corpus` reader goes in its own module), declare `History: full` "
    + "for a `history` charge, or route the row to `orchestrator` if it is fleet-gated by design.";
}

function unreadWarning(unread: string[]): string {
  if (unread.length === 0) return "";
  return `WARNING -- ${unread.length} Region source file(s) do not `
    + `exist in this checkout, so their import closure was NOT read and this is not a clean reading: `
    + `${unread.join(", ")}. If one is a new entry script the tests will import, check by hand what it `
    + "reaches (`unmetClosureRequirements`, `acceptance-commands.ts`) before the row is built.";
}

/**
 * Whether a file is at this path in the checkout the filer stands in. It is `statSync` on purpose: a test reads this file's source and refuses the usual boolean probe by name, to stop a second copy of the acceptance path check growing here.
 * The shared check never sees Region source files, and that test cannot tell the two apart by text.
 * @param path the path, relative to the checkout
 */
function isReadable(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false }) !== undefined;
}

/**
 * A path the Region names that declares nothing is either a typo or a directory that does not exist yet, and the two want opposite responses, so the message names the second case. The derivation reads only tracked files, so a directory this row creates reads like a misspelling.
 * A warning rather than a refusal, because a Region may legitimately mention a path in prose: a line on stderr ends the silence without taking the decision away.
 * @param body the row's body
 */
export function unrecognisedRegionWarning(body: string): string | null {
  const stray = unrecognisedRegionPaths(body);
  if (stray.length === 0) return null;
  return `WARNING -- the \`## Region\` section names ${stray.length} path-shaped item(s) that declare `
    + `NOTHING: ${stray.join(", ")}. B4 will not reserve them and the lane labels will not see them. If `
    + `one is a declaration, check its spelling -- or, if it names a directory this row will CREATE, note `
    + `that nothing reserves it until it is tracked. If it is prose, this line is the only cost.`;
}

/**
 * A directory declared without its slash reserves nothing, and it is not reported as stray, since something else may take it.
 * A refusal would block the row whose author meant the file and mistyped it, so this says what is declared and what it reserves, and leaves the decision alone.
 * @param body the row's body
 */
export function slashlessDirectoryWarning(body: string): string | null {
  const entries = slashlessDirectoryEntries(body);
  if (entries.length === 0) return null;
  return `WARNING -- the \`## Region\` section declares ${entries.length} entr(ies) that name a `
    + `DIRECTORY with no trailing slash: ${entries.join(", ")}. Each reserves NOTHING -- `
    + "`regionCovers` keys on the slash, so a directory without one declares only itself and no file "
    + "beneath it. Add the slash to reserve the tree, or name the files you mean.";
}

/**
 * The count is the message: a Region that reserves a thousand files looks exactly like one that reserves one, so the warning says how many. A warning rather than a refusal, because a directory Region is sometimes exactly right.
 * @param body the row's body
 */
export function directoryRegionWarning(body: string): string | null {
  const directories = directoryReservations(body);
  if (directories.length === 0) return null;
  const named = directories.map(({ entry, files }) => `${entry} (${files} file(s))`).join(", ");
  return `WARNING -- the \`## Region\` section declares ${directories.length} DIRECTORY entr(ies): ${named}. `
    + "Each reserves EVERY file beneath it against every other row until this one closes -- a one-line "
    + "Region that reserves a thousand files looks exactly like one that reserves one. If that is what "
    + "you mean, nothing to do; otherwise name the files, or say the exclusion in words.";
}
