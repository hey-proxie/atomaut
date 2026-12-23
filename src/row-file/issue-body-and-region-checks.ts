import { execFileSync } from "node:child_process";
import { acceptancePathsReason, extractAcceptanceSection, handRunAcceptanceReason, labFetchPathReason } from "../acceptance-commands/suite-and-checkout-commands.ts";
import { classifyCommand } from "../acceptance-commands/acceptance-report-and-closure.ts";
import { jobCapabilities, unmetClosureRequirements } from "../acceptance-commands/command-classes-and-declarations.ts";
import { existsSync, readFileSync, statSync } from "node:fs";
import { leakRefusalReason } from "../lib/leak-patterns.ts";
import { bareRstestRunReason, missingTemplateFields, wholeSuiteAcceptanceReason } from "../row-claim/template-fields-rule.ts";
import { waitingLanguageWarning } from "../row-claim/waiting-language-rule.ts";
import { DEFECT_LABEL } from "../defect-class-line.ts";
import { declaredRegionFiles, declaresNoCommit, directoryReservations, extractLabeledSection, regionPathTokens, slashlessDirectoryEntries, splitRegionEntry, unrecognisedRegionPaths } from "../region-paths.ts";
import { HOME_CHECKOUT, HOME_SETTINGS, homeProjectDeclaration } from "../project-config.ts";
import { cloneOfKey } from "../claim-stall/stall-causes-and-claim-readings.ts";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { projectRootOrRefuse } from "../lib/settings-root.ts";
import { builtInCheckoutOf } from "../built-in-checkout.ts";
import { readUnlessRefused } from "../ticket-port/rows-by-label.ts";
import { rows } from "../plugins/rows.ts";
import { parseWaits, umbrellaEdge } from "../wait-condition.ts";
import { DISTINCT_FROM_FLAG } from "../duplicate-row.ts";
import { ACCEPTANCE_FIELD, ANSWER_PREFIX } from "../project-vocabulary.ts";

export const defaultRun: (cmd: string, args: string[]) => string = (cmd, args): string => execFileSync(cmd, args, { encoding: "utf8" });

/** `gh issue create --help`'s complete flag surface, long and short forms, plus its two inherited flags. */
export const KNOWN_GH_ISSUE_CREATE_FLAGS = [
  "--assignee=", "-a",
  "--attach=",
  "--blocked-by=",
  "--blocking=",
  "--body=", "-b",
  "--body-file=", "-F",
  "--editor", "-e",
  "--label=", "-l",
  "--milestone=", "-m",
  "--parent=",
  "--project=", "-p",
  "--recover=",
  "--template=", "-T",
  "--title=", "-t",
  "--type=",
  "--web", "-w",
  "--help",
  "--repo=", "-R",
];

/**
 * The body text THIS invocation would file, read from its own argv exactly the way `gh issue create`
 * itself would: `--body <text>`, `--body=<text>`, `--body-file <path>`, or `--body-file=<path>`. `null`
 * when none of the four forms is present -- this tool has nothing to check, and says so rather than
 * guessing or letting `gh` file an unchecked body.
 *
 * A `--body-file` value of `-` (gh's own convention for "read stdin") is read as `null` rather than as a
 * literal filename: this wrapper runs synchronously and has no stdin capture of its own, and misreading
 * `-` as a path would throw `ENOENT` on a caller doing exactly what `gh`'s own docs describe.
 * @param argv the command's arguments, read the way `gh` reads them
 */
export function bodyFromArgv(argv: string[]): string | null {
  for (let argIndex = 0; argIndex < argv.length; argIndex++) {
    const body = bodyFlagAt(argv, argIndex);
    if (body !== undefined) return body;
  }
  return null;
}

function bodyFlagAt(argv: string[], argIndex: number): string | null | undefined {
  const arg = argv[argIndex];
  if (arg === "--body") return argv[argIndex + 1] ?? null;
  if (arg.startsWith("--body=")) return arg.slice("--body=".length);
  if (arg.startsWith("--body-file=")) return bodyFileText(arg.slice("--body-file=".length));
  if (arg !== "--body-file") return undefined;
  const path = argv[argIndex + 1];
  return path ? bodyFileText(path) : null;
}

function bodyFileText(path: string): string | null {
  return path === "-" ? null : readFileSync(path, "utf8");
}

/** The sentence a row uses to say which repository its paths are relative to (``The repository is **`a11ign/agent-org`**``). */
const STATED_REPOSITORY = /\brepository is\s+\*{0,2}`([\w.-]+\/[\w.-]+)`/i;

/**
 * THE REPOSITORY A ROW SAYS ITS PATHS ARE RELATIVE TO, or `undefined` when it says none. Exported so `pr-open` reads the
 * sentence the filing check reads, and not a second copy of its shape that could disagree.
 * @param body the row's body
 */
export const statedRepository = (body: string): string | undefined => STATED_REPOSITORY.exec(body)?.[1];

/**
 * A `--ready` row whose Region names a top-level directory its repository does not have is refused here, before `gh` runs: such a row is claimed and worked before anyone reads the path back.
 * A keyed entry with no clone declared on this host is not read, because refusing it would stop every keyed row filing. An unreadable clone is a refusal, not a pass: a failed `git ls-tree` is "could not tell", and this file refuses on silence.
 * @param body the row's body
 * @param [deps] every read is injectable; absent, it is the real one
 * @param deps.code the project's code repositories, each with its key and repo
 * @param deps.trackerRepo the tracker's repository, named in the refusal
 * @param deps.checkoutOf where a repository's clone is, or null when none is declared
 * @param deps.hasTopLevel whether origin/main has the directory at its root, or null when git cannot say
 * @param deps.present whether a clone is on this disk
 * @param deps.act the command the refusal names: `promote` when a backlog row is promoted to Ready
 */
export function absentRegionTopDirReason(body: string, { code = homeProjectDeclaration().code, trackerRepo = homeProjectDeclaration().repo,
  checkoutOf = checkoutOfKey, hasTopLevel = repoHasTopLevelDir, present = existsSync, act = "file --ready" }: { code?: readonly { key: string; repo: string; }[]; trackerRepo?: string;
  checkoutOf?: (key: string) => string | null; hasTopLevel?: (checkout: string, top: string) => boolean | null;
  present?: (checkout: string) => boolean; act?: string; } = {}): string | null {
  const reads = { code, trackerRepo, checkoutOf, hasTopLevel, present, act };
  for (const token of regionPathTokens(body)) {
    const reason = absentTopDirOfToken(token, reads);
    if (reason !== null) return reason;
  }
  return null;
}

type TopDirReads = Required<NonNullable<Parameters<typeof absentRegionTopDirReason>[1]>>;

/**
 * Reads one Region entry against its repository's clone. A clone that is not on this disk is skipped, as an undeclared one is, because the CI runner has no clone to read.
 * @param token the Region entry, keyed or bare
 * @param reads the readers the check is given
 */
function absentTopDirOfToken(token: string, reads: TopDirReads): string | null {
  const { key, path } = splitRegionEntry(token);
  const repo = reads.code.find((entry) => entry.key === key);
  if (repo === undefined) return null;
  const checkout = reads.checkoutOf(key);
  if (checkout === null || !reads.present(checkout)) return null;
  const top = path.split("/")[0];
  const has = reads.hasTopLevel(checkout, top);
  if (has === null) return unreadableTopDirReason({ token, top, repo }, reads.act);
  return has ? null : missingTopDirReason({ token, top, repo }, reads);
}

type TopDirEntry = { token: string; top: string; repo: { key: string; repo: string } };

function unreadableTopDirReason({ token, top, repo }: TopDirEntry, act: string): string {
  return `REFUSING to ${act} -- could not read origin/main of ${repo.repo} to see whether it has \`${top}/\`, so \`${token}\` `
    + "cannot be checked (#855). Fetch origin, then file again.";
}

function missingTopDirReason({ token, top, repo }: TopDirEntry, reads: TopDirReads): string {
  const where = whereTopDirIs({ top, repo }, reads);
  return `REFUSING to ${reads.act} -- the \`## Region\` names \`${token}\`, but ${repo.repo} (the repository this entry builds in) has no `
    + `top-level \`${top}/\`. The tracker is ${reads.trackerRepo}. ${where} (#855).`;
}

function whereTopDirIs({ top, repo }: Omit<TopDirEntry, "token">, { code, checkoutOf, hasTopLevel }: TopDirReads): string {
  const holders = code.filter((other) => other.key !== repo.key).filter((other) => {
    const found = checkoutOf(other.key);
    return found !== null && hasTopLevel(found, top) === true;
  }).map((other) => other.repo);
  return holders.length === 0
    ? `No declared repository has \`${top}/\`, so the path is wrong, not in another repository.`
    : `${holders.join(", ")} ${holders.length === 1 ? "has" : "have"} \`${top}/\`: file the row there, or key the path to that repository.`;
}

/**
 * Where a repository's clone is: the project's first repository is `HOME_CHECKOUT`; a keyed one is `host.json`'s `clones.<key>`, or `null`.
 * @param key the repository's key, empty for the project's first repository
 */
export function checkoutOfKey(key: string): string | null {
  if (key === "") return HOME_CHECKOUT;
  const clone = cloneOfKey(key);
  return "clone" in clone ? clone.clone : null;
}

/**
 * Does `origin/main` of the checkout have `top` at its root? `null` when git cannot say (never a silent `false`).
 * @param checkout the clone's path
 * @param top the top-level directory's name
 */
export function repoHasTopLevelDir(checkout: string, top: string): boolean | null {
  try {
    return execFileSync("git", ["-C", checkout, "ls-tree", "--name-only", "origin/main", "--", top],
      { encoding: "utf8", env: sandboxGitEnv() }).trim() !== "";
  } catch {
    return null;
  }
}

/**
 * A sentence in an Open-check that ASSERTS what the command prints. `Prints \`0\` today`, `returns 3`,
 * `reads 7`, `-> 0`. It is about CLAIMS rather than output, because some rows' checks are a command whose meaning the reader judges, and mandating output would refuse those.
 */
const ASSERTS_AN_OUTPUT = /\b(?:prints?|returns?|reads?|outputs?|gives?|yields?)\b[^.\n]{0,40}?[`'"]?-?\d/i;

/** A line that looks like something being RUN rather than something it printed. */
const LOOKS_LIKE_A_COMMAND = /^\s*(?:\$\s+)?(?:pnpm|npx|npm|node|git|gh|grep|rg|sed|awk|cat|ls|find|python3?|bash|sh)\b/;

/**
 * A `$ ` prompt marks a command whatever its first word: the paste's own prompt is evidence that the line was typed. The allowlist still recognises an unprompted command.
 */
const PROMPTED_COMMAND = /^\s*\$\s+\S/;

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
export function malformedAcceptanceCommandWarning(body: string, { classify = classifyCommand }: { classify?: typeof classifyCommand; } = {}): string | null {
  const section = extractAcceptanceSection(body);
  if (section.kind !== "commands") return null;
  const capabilities = jobCapabilities(body);
  const prose = section.commands.filter((command) => !namesAPath(command)
    && classify(command, { capabilities }).verdict === "prose");
  if (prose.length === 0) return null;
  const raw = extractLabeledSection(body, ACCEPTANCE_FIELD) ?? "";
  const glued = prose.filter((line) => gluedToClosingFence(raw, line));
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
function gluedToClosingFence(section: string, line: string): boolean {
  const lines = section.split(/\r\n|\r|\n/);
  const at = lines.findIndex((candidate) => candidate.trim() === line);
  if (at < 1 || !lines[at - 1].trim().startsWith("```")) return false;
  const fencesBefore = lines.slice(0, at - 1).filter((earlierLine) => earlierLine.trim().startsWith("```")).length;
  return fencesBefore % 2 === 1;
}

/**
 * A command whose first real token is a path (`.venv/bin/pytest`, `./scripts/x.sh`). `classifyCommand` calls one `prose` when the file is not executable in this checkout, and a venv or a script a CI job creates is absent from the filer's.
 * @param command the command line
 */
function namesAPath(command: string): boolean {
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
export function regionClosureWarning(body: string, { exists = isReadable, walk = unmetClosureRequirements }: {
    exists?: (path: string) => boolean;
    walk?: typeof unmetClosureRequirements;
} = {}): string | null {
  const section = extractAcceptanceSection(body);
  if (section.kind !== "commands" || !section.commands.some((c) => TEST_COMMAND.test(c))) return null;
  const files = (declaredRegionFiles(body) ?? []).filter((file) => WALKABLE_SOURCE.test(file));
  const capabilities = jobCapabilities(body);
  const unread = files.filter((file) => !exists(file));
  const charges = files.filter((file) => exists(file)).flatMap((file) => walk(file, capabilities)
    .filter((hit) => hit.requirement !== TEST_DECLARABLE)
    .map((hit) => `${file}: needs \`${hit.requirement}\`, which this job does not have -- ${hit.message}`));
  if (charges.length === 0 && unread.length === 0) return null;
  const chargeText = charges.length === 0 ? "" : `WARNING -- the \`## Region\` names source file(s) whose `
    + `import closure needs a capability the acceptance job lacks, and this row's Acceptance `
    + `runs tests: ${charges.join("; ")}. \`pr-open\` will refuse a test command that reaches it. Keep what the `
    + "test imports out of that closure (a `corpus` reader goes in its own module), declare `History: full` "
    + "for a `history` charge, or route the row to `orchestrator` if it is fleet-gated by design.";
  const unreadText = unread.length === 0 ? "" : `WARNING -- ${unread.length} Region source file(s) do not `
    + `exist in this checkout, so their import closure was NOT read and this is not a clean reading: `
    + `${unread.join(", ")}. If one is a new entry script the tests will import, check by hand what it `
    + "reaches (`unmetClosureRequirements`, `acceptance-commands.ts`) before the row is built.";
  return [chargeText, unreadText].filter((text) => text !== "").join(" ");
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
  const dirs = directoryReservations(body);
  if (dirs.length === 0) return null;
  const named = dirs.map(({ entry, files }) => `${entry} (${files} file(s))`).join(", ");
  return `WARNING -- the \`## Region\` section declares ${dirs.length} DIRECTORY entr(ies): ${named}. `
    + "Each reserves EVERY file beneath it against every other row until this one closes -- a one-line "
    + "Region that reserves a thousand files looks exactly like one that reserves one. If that is what "
    + "you mean, nothing to do; otherwise name the files, or say the exclusion in words.";
}


type SpecValue = string | SpecValue[] | { [key: string]: SpecValue };
type SpecLine = { indent: number; text: string; raw: string; };

/** The words a `then` may be made of and still assert nothing. The deeper vagueness lint is a11ign#5117's, at Ready. */
const EMPTY_THENS: ReadonlySet<string> = new Set(["works", "correct", "as expected", "ok"]);
const SPEC_KEY_LINE = /^("[^"]*"|'[^']*'|[A-Za-z_][\w.-]*):(?:\s+(.*))?$/;

export class SpecUnreadable extends Error {}

const asList = (value: SpecValue | undefined): SpecValue[] | null => (Array.isArray(value) ? value : null);
const asMap = (value: SpecValue | undefined): { [key: string]: SpecValue } | null =>
  value !== undefined && typeof value === "object" && !Array.isArray(value) ? value : null;
const isBlank = (value: SpecValue | undefined): boolean => value === undefined || (typeof value === "string" && value.trim() === "")
  || (Array.isArray(value) && value.length === 0) || (typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0);

/**
 * The `row-file:` refusal a check's reason makes, or `null` when the check passed (an empty reason passed).
 * @param reason the check's reason, empty when it passed
 */
const rowFileRefusalOf = (reason: string | null | undefined): string | null => (reason ? `row-file: ${reason}` : null);

/**
 * Refuses a row body before `gh` files it, or returns `null` when every check passed. A leak is checked before the template shape, on its own facts, so it is refused whether or not the rest of the body is well-formed.
 * Presence is checked before content, because a missing section and a whole-suite command need different fixes. A command that can run but never pass, such as `rstest run` without the test's config, is refused as such. The fourth capability is refused beside the classifier whose verdict it moves earlier; this file owns only the call.
 * The path checks come last, because a whole-suite command names no path and must be refused for what it is, not for naming nothing; and a `runs/` path is never refused as absent, so nothing else would look at it.
 * @param body the row's body, or null when no body flag was given
 * @param options the checks' switches
 * @param options.specBlock whether the spec-block rule is on; absent, the project's flag decides
 */
export function fileRefusalReason(body: string | null, options: { specBlock?: boolean } = {}): string | null {
  if (body === null) {
    return "row-file: no --body or --body-file (or --body-file -) found in these arguments -- this tool "
      + "cannot check a body it cannot read, so it refuses rather than filing one unchecked. Pass one of "
      + "them so the three required sections (Region, Acceptance, Open-check) can be checked before this "
      + "reaches GitHub.";
  }
  const leak = leakRefusalReason(body);
  if (leak) return `row-file: ${leak}`;
  const missing = missingTemplateFields(body);
  if (missing.length > 0) {
    return `row-file: REFUSING to file -- missing ${missing.join(", ")}. The issue template requires all `
      + "three (Region, Acceptance, Open-check) but the web form that enforces that does not apply to "
      + "`gh issue create`. Add the missing section(s) as a `## <Field>` heading with real content under "
      + "it, then file again -- whoever claims this row later has less context than you have right now.";
  }
  const unreadableWait = unreadableWaitReason(body);
  if (unreadableWait) return unreadableWait;
  const regionRefusal = regionRefusalOf(body);
  if (regionRefusal) return regionRefusal;
  const acceptance = acceptanceShapeRefusal(body);
  if (acceptance) return `row-file: ${acceptance}`;
  const specBlock = (options.specBlock ?? readSpecBlockFlag()) ? specBlockRefusal(body) : null;
  if (specBlock) return `row-file: ${specBlock}`;
  const wholeSuite = wholeSuiteAcceptanceReason(body, "row-file");
  if (wholeSuite) return wholeSuite;
  const bareRstest = bareRstestRunReason(body, "row-file");
  if (bareRstest) return bareRstest;
  const handRun = handRunAcceptanceReason(body, "row-file");
  if (handRun) return handRun;
  const paths = acceptancePathsReason(body, "row-file", { builtInCheckout: builtInCheckoutOf(body) });
  if (paths) return paths;
  return labFetchPathReason(body, "row-file");
}

/**
 * The first region refusal: the Region, the bare keyed region, or the open-check transcript. The first of the three that refuses, asked in this order: `??` stops at the first refusal, so the later checks are not asked.
 * @param body the issue body
 * @returns the first region refusal, or null
 */
function regionRefusalOf(body: string): string | null {
  return rowFileRefusalOf(regionRefusalReason(body)) ?? rowFileRefusalOf(bareKeyedRegionReason(body)) ?? rowFileRefusalOf(openCheckTranscriptRefusal(body));
}

/**
 * THE `spec` BLOCK VERDICT, PURE (`null` means proceed). Exported so `row-promote` and the Ready-time spec lint can call it.
 * A row with no spec fence is exempt: the row states its own exemption, and this does not guess it.
 * @param body the row's body
 */
export function specBlockRefusal(body: string): string | null {
  const { blocks, unterminated } = specFencesOf(body);
  if (unterminated) return "REFUSING to file -- a ```spec fence is never closed, so its block cannot be read. Close it with a line of three backticks.";
  if (blocks.length === 0) return null;
  if (blocks.length > 1) {
    return `REFUSING to file -- the body has ${blocks.length} \`spec\` fences; a build row carries ONE spec block. Merge them into one.`;
  }
  const read = specProblemsOf(blocks[0]!);
  if ("unreadable" in read) return `REFUSING to file -- the \`spec\` block does not read as YAML: ${read.unreadable}.`;
  const { problems } = read;
  if (problems.length === 0) return null;
  return `REFUSING to file -- the \`spec\` block fails at \`${problems[0]!.split(":")[0]}\`: ${problems.join("; ")}. A build row's spec names \`files\`, \`tests\` (\`path\` and `
    + "`cases`, each with a `given`, `when` and `then` that asserts something), `run` and `out_of_scope`; a Haiku-tier engineer has less context than you have now.";
}

function specProblemsOf(source: string): { problems: string[] } | { unreadable: string } {
  try {
    return { problems: specFieldProblems(parseSpecYaml(source)) };
  } catch (cause) {
    if (!(cause instanceof SpecUnreadable)) throw cause;
    return { unreadable: cause.message };
  }
}

/**
 * The block's value, or a thrown `SpecUnreadable`. Read without a YAML parser, deliberately: `yaml` is a devDependency and this file runs from the tool's checkout without one, so anything outside the small grammar a spec uses is refused as unreadable rather than guessed at.
 * `spec-block-refusal.test.ts` parses the same blocks with `yaml` and asserts that the two agree, which makes this a reading of YAML rather than a second dialect. A `+` chomping indicator is read as clip, which no check here can tell apart.
 * @param source the spec block's text, without its fences
 */
export function parseSpecYaml(source: string): SpecValue {
  const lines: SpecLine[] = specLinesOf(source);
  let at = 0;
  const atIsBlank = (): boolean => at < lines.length && (lines[at]!.text === "" || lines[at]!.text.startsWith("#"));
  const skipBlank = (): void => { while (atIsBlank()) at += 1; };
  const nextDeeper = (than: number): SpecLine | null => { skipBlank(); const line = lines[at]; return line && line.indent > than ? line : null; };

  const blockScalar = (parentIndent: number, header: string): string => {
    const folded = header.startsWith(">");
    const taken = linesUnder(parentIndent);
    const blockIndent = taken.find((line) => line.text !== "")?.indent ?? -1;
    const body = taken.map((line) => (line.text === "" ? "" : line.raw.slice(blockIndent)));
    while (body.length > 0 && body[body.length - 1] === "") body.pop();
    const text = body.join(folded ? " " : "\n");
    return header.includes("-") || text === "" ? text : `${text}\n`;
  };

  const linesUnder = (parentIndent: number): SpecLine[] => {
    const taken: SpecLine[] = [];
    for (; at < lines.length && (lines[at]!.text === "" || lines[at]!.indent > parentIndent); at += 1) taken.push(lines[at]!);
    return taken;
  };

  const valueAfter = (parentIndent: number, rest: string, { sameIndentSequence }: { sameIndentSequence: boolean; }): SpecValue => {
    if (/^[|>][+-]?(?:\s+#.*)?$/.test(rest)) return blockScalar(parentIndent, rest);
    if (rest !== "" && !rest.startsWith("#")) return readSpecScalar(rest);
    const deeper = nextDeeper(parentIndent);
    if (deeper) return node(deeper.indent);
    skipBlank();
    const same = lines[at];
    const isSameSequenceItem = sameIndentSequence && same && same.indent === parentIndent && /^-(\s|$)/.test(same.text);
    if (isSameSequenceItem) return node(parentIndent);
    return "";
  };

  const sequence = (indent: number): SpecValue[] => {
    const items: SpecValue[] = [];
    for (skipBlank(); at < lines.length && lines[at]!.indent === indent && /^-(\s|$)/.test(lines[at]!.text); skipBlank()) {
      items.push(sequenceItem(indent));
    }
    return items;
  };

  const sequenceItem = (indent: number): SpecValue => {
    const line = lines[at]!;
    const rest = line.text.slice(1).trim();
    if (SPEC_KEY_LINE.test(rest)) return mappingItem(line, rest);
    at += 1;
    return valueAfter(indent, rest, { sameIndentSequence: false });
  };

  const mappingItem = (line: SpecLine, rest: string): SpecValue => {
    const offset = line.raw.indexOf(rest, line.indent + 1);
    lines[at] = { indent: offset, text: rest, raw: " ".repeat(offset) + rest };
    return mapping(offset);
  };

  const mapping = (indent: number): { [key: string]: SpecValue } => {
    const map: { [key: string]: SpecValue } = {};
    for (skipBlank(); at < lines.length && lines[at]!.indent === indent; skipBlank()) {
      const [key, value] = mappingEntry(map, indent);
      map[key] = value;
    }
    const stray = lines[at];
    if (stray && stray.indent > indent) throw new SpecUnreadable(`line \`${stray.text.slice(0, 40)}\` is indented under a value that cannot hold it`);
    return map;
  };

  const mappingEntry = (map: { [key: string]: SpecValue }, indent: number): [string, SpecValue] => {
    const line = lines[at]!;
    const found = SPEC_KEY_LINE.exec(line.text);
    if (!found) throw new SpecUnreadable(`line \`${line.text.slice(0, 40)}\` is not a \`key: value\` line`);
    const key = found[1]!.replace(/^(["'])(.*)\1$/, "$2");
    if (Object.hasOwn(map, key)) throw new SpecUnreadable(`the key \`${key}\` appears twice at one level`);
    at += 1;
    return [key, valueAfter(indent, found[2]?.trim() ?? "", { sameIndentSequence: true })];
  };

  const node = (indent: number): SpecValue => (/^-(\s|$)/.test(lines[at]!.text) ? sequence(indent) : mapping(indent));

  skipBlank();
  if (at >= lines.length) return {};
  const value = node(lines[at]!.indent);
  skipBlank();
  if (at < lines.length) throw new SpecUnreadable(`line \`${lines[at]!.text.slice(0, 40)}\` is outside the block's top-level map`);
  return value;
}

/**
 * The block's lines, each with its indent, trimmed text and raw text, or a thrown `SpecUnreadable` for a tab-indented one.
 * @param source the spec block's text
 */
function specLinesOf(source: string): SpecLine[] {
  return source.split("\n").map((raw) => {
    if (/^\s*\t/.test(raw)) throw new SpecUnreadable("a line is indented with a tab, which YAML does not allow");
    return { indent: raw.length - raw.trimStart().length, text: raw.trim(), raw };
  });
}

/**
 * One scalar, flow list or empty flow map from the text after `key:` or `- `.
 * @param rest the text after `key:` or `- `
 */
function readSpecScalar(rest: string): SpecValue {
  const text = rest.startsWith("\"") || rest.startsWith("'") ? rest.replace(/^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')\s*(?:#.*)?$/, "$1") : rest.replace(/\s+#.*$/, "").trim();
  if (text === "~" || text === "null") return "";
  if (text === "[]") return [];
  if (text === "{}") return {};
  if (text.startsWith("\"") || text.startsWith("'")) return unquoteSpecScalar(text);
  if (/^[&*!{|>]/.test(text) && !/^[|>][+-]?$/.test(text)) throw new SpecUnreadable(`\`${text.slice(0, 20)}\` (an anchor, alias, tag or flow map) is not read in a spec block`);
  if (text.startsWith("[")) {
    if (!text.endsWith("]") || /[[{]/.test(text.slice(1, -1))) throw new SpecUnreadable(`the flow list \`${text.slice(0, 30)}\` is nested or not closed on its line`);
    return text.slice(1, -1).split(",").map((item) => item.trim()).filter((item) => item !== "").map((item) => String(readSpecScalar(item)));
  }
  return text;
}

function unquoteSpecScalar(text: string): string {
  if (text.startsWith("\"")) {
    if (!/^"(?:[^"\\]|\\.)*"$/.test(text)) throw new SpecUnreadable(`the double-quoted scalar \`${text}\` is not closed on its line`);
    return text.slice(1, -1).replace(/\\(["\\n])/g, (_all, c: string) => (c === "n" ? "\n" : c));
  }
  if (!/^'(?:[^']|'')*'$/.test(text)) throw new SpecUnreadable(`the single-quoted scalar \`${text}\` is not closed on its line`);
  return text.slice(1, -1).replaceAll("''", "'");
}

/**
 * The bodies of every ```spec fence in a row body, in order, or the reason one is not closed. Other fences are skipped whole, since a 4-backtick fence may SHOW a spec.
 * @param body the row's body
 */
function specFencesOf(body: string): { blocks: string[]; unterminated: boolean; } {
  const blocks: string[] = [];
  const lines = body.split("\n");
  for (let fence = nextFence(lines, 0); fence !== null; fence = nextFence(lines, fence.end + 1)) {
    if (fence.end >= lines.length) return { blocks, unterminated: fence.info === "spec" };
    if (fence.info === "spec") blocks.push(lines.slice(fence.start + 1, fence.end).join("\n"));
  }
  return { blocks, unterminated: false };
}

const FENCE_OPENING = /^ {0,3}(`{3,})\s*([\w-]*)\s*$/;

function nextFence(lines: string[], from: number): { start: number; end: number; info: string } | null {
  const start = lines.findIndex((line, index) => index >= from && FENCE_OPENING.test(line));
  if (start === -1) return null;
  const [, ticks, info] = FENCE_OPENING.exec(lines[start]!)!;
  const close = new RegExp(`^ {0,3}\`{${ticks!.length},}\\s*$`);
  const end = lines.findIndex((line, index) => index > start && close.test(line));
  return { start, info: info!, end: end === -1 ? lines.length : end };
}

/**
 * Every way one spec's parsed value fails the grammar, as `<field path>: <why>` (the first is what the refusal leads with).
 * @param spec the spec's parsed value
 */
function specFieldProblems(spec: SpecValue): string[] {
  const root = asMap(spec);
  if (!root) return ["spec: the block is not a map of fields (`files`, `tests`, `run`, `out_of_scope`)"];
  const problems: string[] = [];
  const need = (path: string, value: SpecValue | undefined): boolean => {
    if (value === undefined) { problems.push(`${path}: missing (a required field)`); return false; }
    if (isBlank(value)) { problems.push(`${path}: empty`); return false; }
    return true;
  };
  const strings = (path: string, value: SpecValue): void => {
    const list = asList(value);
    if (!list) { problems.push(`${path}: must be a list`); return; }
    list.forEach((item, i) => { if (typeof item !== "string" || item.trim() === "") problems.push(`${path}[${i}]: empty or not a string`); });
  };
  const checkCaseSentence = (at: string, name: "given" | "when" | "then", value: SpecValue | undefined): void => {
    if (!need(at, value)) return;
    if (typeof value !== "string") { problems.push(`${at}: must be a sentence`); return; }
    const said = value.trim().toLowerCase().replace(/[\s.!]+$/, "");
    if (name === "then" && EMPTY_THENS.has(said)) problems.push(`${at}: \`${said}\` asserts nothing -- name the value, the output or the refusal that is observed`);
  };
  if (need("files", root.files)) strings("files", root.files!);
  const tests = root.tests;
  if (need("tests", tests)) noteTestsProblems({ tests, problems, checkCaseSentence, need });
  const runRefused = need("run", root.run) && (typeof root.run !== "string" || /\n/.test(root.run.trim()));
  if (runRefused) problems.push("run: must be ONE command on one line");
  const scopeRefused = need("out_of_scope", root.out_of_scope) && !(typeof root.out_of_scope === "string" || asList(root.out_of_scope));
  if (scopeRefused) problems.push("out_of_scope: must be a sentence or a list");
  problems.push(...optionalFieldProblems(root));
  return problems;
}

type NoteTestsPr = Readonly<{ tests: SpecValue; problems: string[]; checkCaseSentence: (at: string, name: "given" | "when" | "then", value: SpecValue | undefined) => void; need: (path: string, value: SpecValue | undefined) => boolean; }>;

function noteTestsProblems({ tests, problems, checkCaseSentence, need }: NoteTestsPr): void {
  const map = asMap(tests);
  if (!map) { problems.push("tests: must be a map with `path` and `cases`"); return; }
  if (need("tests.path", map.path) && typeof map.path !== "string") problems.push("tests.path: must be one path");
  if (!need("tests.cases", map.cases)) return;
  const cases = asList(map.cases);
  if (!cases) { problems.push("tests.cases: must be a list"); return; }
  cases.forEach((one, caseIndex) => noteCaseProblems({ one, caseIndex, problems, checkCaseSentence }));
}

type NoteCasePr = Readonly<{ one: SpecValue; caseIndex: number; problems: string[]; checkCaseSentence: (at: string, name: "given" | "when" | "then", value: SpecValue | undefined) => void; }>;

function noteCaseProblems({ one, caseIndex, problems, checkCaseSentence }: NoteCasePr): void {
  const fields = asMap(one);
  if (!fields) { problems.push(`tests.cases[${caseIndex}]: must be a map with \`given\`, \`when\` and \`then\``); return; }
  for (const name of ["given", "when", "then"] as const) checkCaseSentence(`tests.cases[${caseIndex}].${name}`, name, fields[name]);
}

/**
 * The optional spec fields (`errors`, `examples`) that are present but blank.
 * @param root the spec's parsed fields
 * @returns the problems for present-but-empty optional fields
 */
function optionalFieldProblems(root: { [key: string]: SpecValue }): string[] {
  const problems: string[] = [];
  for (const optional of ["errors", "examples"] as const) {
    if (root[optional] !== undefined && isBlank(root[optional])) problems.push(`${optional}: present but empty (omit it, or fill it)`);
  }
  return problems;
}

/**
 * A project with no declaration at this checkout never declared the flag, so it is off.
 */
function readSpecBlockFlag(): boolean {
  const declarationPath = `${projectRootOrRefuse(HOME_SETTINGS, "the spec-block flag (rows.specBlock in .agent-org/project.json)")}/.agent-org/project.json`;
  try {
    return specBlockFlagOf(readFileSync(declarationPath, "utf8"));
  } catch (cause) {
    void cause;
    return false;
  }
}

/**
 * `rows.specBlock` of a project declaration's TEXT: on only when exactly `true`, so absent, unreadable and mistyped are all OFF. Text that is not JSON is not a declaration that turned the flag on; the declaration reader refuses it where it matters.
 * @param declarationText the project declaration's text
 */
export function specBlockFlagOf(declarationText: string): boolean {
  try {
    return JSON.parse(declarationText)?.rows?.specBlock === true;
  } catch (cause) {
    void cause;
    return false;
  }
}

/**
 * A `Waiting-for:` line the gate cannot read is refused where it is written, since no gate acts on an unreadable wait and the row would stand on it for ever.
 * The reader is `wait-condition.ts`'s own, so this cannot drift from what the gate reads. `manual` is a readable wait.
 * @param body the row's body
 */
export function unreadableWaitReason(body: string): string | null {
  const unreadable = parseWaits(body).filter((wait) => wait.state === "unreadable");
  if (unreadable.length === 0) return null;
  const quoted = unreadable.map((wait) => `\`Waiting-for: ${wait.text}\``).join(", ");
  return `row-file: REFUSING to file -- ${quoted} is outside the grammar the gate reads, so nothing would ever lift this wait: the row would stand on a sentence for ever `
    + "(#4090 was parked ten hours on one after its condition was true). Write the condition as one of `closed #n`, `merged #n`, `labelled|unlabelled <label> #n`, "
    + "`published <pkg>@<dist-tag>`, `<pkg> latest = next`, `tagged <tag>`, or `manual` (a wait no field can express, counted). "
    + `A wait on a SESSION's act is not a \`Waiting-for:\` line: put the \`${ANSWER_PREFIX}<session>\` label on the row, and removing it IS the answer. Nothing was filed.`;
}

/**
 * `missingTemplateFields` checks only that the Acceptance heading exists, so this checks what the heading holds. The parser is called, never copied: which lines count as a header is `acceptance-commands.ts`'s rule, and a second copy here would drift from the one CI runs.
 * So this refuses exactly what that parser cannot read, `duplicate` and `missing`, and names the one-header forms that pass.
 * @param body the row's body
 */
export function acceptanceShapeRefusal(body: string): string | null {
  const section = extractAcceptanceSection(body);
  if (section.kind === "duplicate") {
    const where = section.occurrences.map((o) => `line ${o.line}: \`${o.text}\``).join("; ");
    return `REFUSING to file -- the Acceptance section has ${section.occurrences.length} headers, which CI's `
      + `acceptance parser reads as DUPLICATE and fails on: ${where}. Keep exactly one: \`## Acceptance: none — `
      + "<reason>` on the heading line itself, or a `## Acceptance` heading followed by a fenced command block.";
  }
  if (section.kind === "missing") {
    return "REFUSING to file -- the Acceptance section is present, but CI's acceptance parser finds nothing in it "
      + "(MISSING): no command under the heading, or `none` with no reason. Put a command under `## Acceptance` "
      + "in a fenced block, or write `## Acceptance: none — <reason>` with the reason stated.";
  }
  return null;
}

/**
 * A transcript counts only if it was pasted from a run, and adjacency is the closest property a check can read: a figure from the run sits under its command, and a reconstructed one usually does not.
 * It cannot tell a real transcript from an invented adjacent one. It refuses the defect that actually happened, an assertion with no transcript, or one pasted somewhere else.
 * @param body the row's body
 */
export function openCheckTranscriptRefusal(body: string): string | null {
  const section = extractLabeledSection(body, "Open-check");
  if (section === null) return null;
  const prose = section.replace(/```[\s\S]*?```/g, " ");
  if (!ASSERTS_AN_OUTPUT.test(prose)) return null;
  if (hasAdjacentTranscript(section)) return null;
  return "REFUSING to file -- the `## Open-check` section ASSERTS what the command prints, and no "
    + "transcript in it shows a command with its output directly underneath. Paste the run: the command "
    + "on one line and what it printed on the next, in one fenced block. A transcript is only a "
    + "transcript if it was pasted FROM A RUN -- a claim reconstructed from what you expect the command "
    + "to say is the defect this refuses, and it has cost this repo eleven rows in one day.";
}

/**
 * Is there a transcript in `section` whose output sits directly under its command? A check that only looked for a command and a number in the block would bless a reconstructed transcript, so the output must sit under the command.
 * @param section the Open-check section's text
 */
function hasAdjacentTranscript(section: string): boolean {
  for (const fence of section.match(/```[\s\S]*?```/g) ?? []) {
    if (fenceHasAdjacentPair(fence)) return true;
  }
  return false;
}

/**
 * Two commands in a row are two commands, and a command on a fence's last line printed nothing, so only a command followed by a non-command line counts.
 * @param fence the fence's text, its ticks included
 */
function fenceHasAdjacentPair(fence: string): boolean {
  const lines = fence.split("\n").slice(1, -1).filter((line) => line.trim() !== "");
  for (let lineIndex = 0; lineIndex < lines.length - 1; lineIndex += 1) {
    if (isCommandLine(lines[lineIndex]) && lines[lineIndex + 1] !== undefined && !isCommandLine(lines[lineIndex + 1])) return true;
  }
  return false;
}

/**
 * @param line the line, or undefined past the end
 */
function isCommandLine(line: string | undefined): boolean {
  return line !== undefined && (PROMPTED_COMMAND.test(line) || LOOKS_LIKE_A_COMMAND.test(line));
}

/**
 * A Region in a keyed repository must spell its key, or `pr-open` refuses every path of the PR that finishes the row. A bare path is read as the project's first repository's tree, so a row that names a keyed repository would have its paths read as outside the Region. Said here, while the filer still holds the row.
 * Only a stated repository is read, so a body that names none, or a prose mention of another repository, is never refused.
 * @param body the row's body
 * @param [deps] the seams the check is read with; absent, the real ones
 * @param deps.code the project's code repositories, each with its key and repo
 */
export function bareKeyedRegionReason(body: string, { code = homeProjectDeclaration().code }: { code?: readonly { key: string; repo: string; }[]; } = {}): string | null {
  const stated = statedRepository(body);
  const keyed = code.find((entry) => entry.key !== "" && entry.repo === stated);
  if (keyed === undefined) return null;
  const bare = (declaredRegionFiles(body) ?? []).filter((entry) => splitRegionEntry(entry).key === "");
  if (bare.length === 0) return null;
  const example = `${keyed.key}:${bare[0]}`;
  return `REFUSING to file -- the body says its repository is ${keyed.repo}, but ${bare.length} \`## Region\` entr(ies) are spelled bare: `
    + `${bare.join(", ")}. A bare path is the project's FIRST repository's tree, so \`pr-open --repo ${keyed.repo}\` would read every `
    + `changed path of the PR as outside the Region. Prefix each with the repository's key: \`${example}\` (#3056).`;
}

/**
 * A Region that names no file is refused unless it says its deliverable is not a commit. A Region naming no path reserves nothing under B4, so a row that simply forgot its paths is indistinguishable from one that has none, and nobody can route around it.
 * The Region section alone is read, since a declaration that can be made accidentally somewhere else is the easy path past this check. The declaration is read through the shared `declaresNoCommit`, not a regex, so the two readers cannot disagree.
 * @param body the row's body
 */
export function regionRefusalReason(body: string): string | null {
  if ((declaredRegionFiles(body) ?? []).length > 0) return null;
  if (declaresNoCommit(body)) return null;
  return "REFUSING to file -- the `## Region` section names no file, and nothing says that is deliberate. "
    + "A Region naming no path reserves nothing under B4, so a row that simply FORGOT its paths is "
    + "indistinguishable from one that has none, and nobody can route around it. Either name the files "
    + "this row will change, or write `its deliverable is not a commit` in the Region section -- which is "
    + "the sentence #989's in-build rule already uses for a settings change, a ruling, or a measurement "
    + "posted on the row.";
}

/**
 * A native `blocked-by` clears only when the blocker closes, all of its done-whens, so an edge onto a row with several done-whens must say which one it waits for, or the filing must wait on a condition instead.
 * `null` means proceed. A blocker that cannot be read, or is already closed, is not refused: that is an unknown, and a closed row holds nothing.
 * @param body the filing row's body, the holder of the `blocked-by` edge
 * @param argv the filing command's arguments, whose `--blocked-by` numbers are read
 * @param deps the reads, injectable; absent, the real ones
 * @param deps.read reads a blocker's state and body from the tracker, or null when it cannot
 */
export function blockedByRefusal(body: string, argv: string[], { read }: { read: (number: number) => { state: string; body: string; } | null; }): string | null {
  for (const number of blockedByNumbers(argv)) {
    const edge = umbrellaEdgeOnto({ number, blocker: read(number) }, body);
    if (edge) return unnamedDoneWhenRefusal(number, edge.doneWhens);
  }
  return null;
}

function umbrellaEdgeOnto({ number, blocker }: { number: number; blocker: { state: string; body: string } | null }, body: string) {
  return blocker && String(blocker.state).toUpperCase() === "OPEN" ? umbrellaEdge({ holderBody: body, blocker: { number, body: blocker.body } }) : null;
}

function unnamedDoneWhenRefusal(number: number, doneWhens: number): string {
  return `row-file: REFUSING to file -- \`--blocked-by=${number}\` names a row of ${doneWhens} done-whens and does not say which one this row waits for, so it holds `
    + `until ALL ${doneWhens} are done. Either name it with a line \`Waits-on-done-when: ${number}.<k>\` (k is 1 to ${doneWhens}) in the body, or wait on the CONDITION `
    + "with a \`Waiting-for:\` line the gate reads (\`published <pkg>@<dist-tag>\`, \`<pkg> latest = next\`, \`tagged <tag>\`, \`closed #n\`, \`merged #n\`).";
}

/**
 * THE ROW NUMBERS A FILING NAMES AS BLOCKERS: `--blocked-by=3778,12`, `--blocked-by #3778`, repeated or not. A reference of another form (a URL, `owner/repo#n`) is not read:
 * its done-whens are not this repository's to count, and an unread edge is not an umbrella one.
 * @param argv the filing command's arguments
 */
export function blockedByNumbers(argv: string[]): number[] {
  const values = argv.flatMap((arg, argIndex) => {
    if (arg.startsWith("--blocked-by=")) return [arg.slice("--blocked-by=".length)];
    return arg === "--blocked-by" && argv[argIndex + 1] !== undefined ? [argv[argIndex + 1]] : [];
  });
  return values.flatMap((value) => value.split(",")).flatMap((ref) => /^#?(\d+)$/.exec(ref.trim())?.slice(1).map(Number) ?? []);
}

/**
 * An unreadable blocker is an unknown, never an umbrella.
 * @param number the blocker's row number
 * @param run runs a `gh` command and returns its output
 * @param repo the tracker the new row is filed in, where its blocker lives
 * @returns the blocker, `null` when it cannot be read
 */
export function readBlocker(number: number, run: (cmd: string, args: string[]) => string, repo: string): { state: string; body: string; } | null {
  const { argumentsRunOf, blockerRowOf } = rows();
  return blockerRowOf({ number, repo, run: argumentsRunOf(run) });
}

/**
 * The `--session=<name>` value, or `null` when absent -- the same convention `row-claim.ts` requires for
 * dispatch/claim/decline, reused rather than a second, independently-typed flag.
 * @param argv the filing command's arguments
 */
export function sessionFromArgv(argv: string[]): string | null {
  const flag = argv.find((a) => a.startsWith("--session="));
  return flag ? flag.slice("--session=".length) : null;
}

/**
 * `argv` with any `--body`/`--body-file` form removed and replaced by a single `--body <augmentedBody>`,
 * and `--session=`/`--ready`/`--tracker=` removed entirely -- `gh issue create` knows neither and would refuse them
 * as unknown flags. Every other argument (title, labels, ...) passes through in its original position,
 * unchanged.
 * @param argv the filing command's arguments
 * @param session the session that files the row
 * @param body the body BEFORE augmentation
 */
export function withFiledBy(argv: string[], session: string, body: string): string[] {
  const kept = [];
  for (let argIndex = 0; argIndex < argv.length; argIndex++) {
    if (OWN_VALUE_FLAGS.includes(argv[argIndex])) argIndex += 1;
    else if (!isOwnFlag(argv[argIndex])) kept.push(argv[argIndex]);
  }
  kept.push("--body", appendFiledBy(body, session));
  return kept;
}

const OWN_VALUE_FLAGS: readonly string[] = ["--body", "--body-file", "--session"];

function isOwnFlag(arg: string): boolean {
  const prefixes = ["--body=", "--body-file=", "--session=", TRACKER_FLAG, ROADMAP_FLAG, DISTINCT_FROM_FLAG];
  return prefixes.some((prefix) => arg.startsWith(prefix)) || arg === READY_FLAG || arg === ALLOW_SAME_TITLE_FLAG;
}

/**
 * `body` with a trailing `Filed-by: <session>` line. Appended after the
 * body's own trailing whitespace is trimmed, so it always lands on its own line regardless of whether the
 * caller's body already ended with one.
 * @param body the body as written
 * @param session the session that files the row
 */
export function appendFiledBy(body: string, session: string): string {
  return `${body.replace(/\s+$/, "")}\n\nFiled-by: ${session}\n`;
}

/**
 * The flag this file owns, not `gh`'s: `withFiledBy` strips it, so the `gh`-facing list of flags never needs to know it.
 */
export const READY_FLAG = "--ready";

/**
 * `--tracker=<key>` overrides the tracker `rowTracker` reads off the Region. `withFiledBy` strips it, which is why it is not in the `gh`-facing list.
 */
export const TRACKER_FLAG = "--tracker=";

/**
 * `--kind defect` (or `--kind=defect`) adds the `defect` label, which makes a pull request that closes the row owe a `Class:` line. Any other value is refused before anything is filed: a typo must not file an unmarked row the check never reads.
 */
export const KIND_FLAG = "--kind";
/** The labels a `--kind` value adds, by value. */
export const KIND_LABELS = Object.freeze({ defect: DEFECT_LABEL });

/**
 * The one override of the same-title check: a filing run launched twice filed rows twice, and nothing asked whether an open row already had the title. Stripped before `gh` sees it, as `--ready` is.
 */
export const ALLOW_SAME_TITLE_FLAG = "--allow-same-title";

/**
 * `--roadmap=<option>` names the `Roadmap` value a row filed under a roadmap epic is boarded with. Stripped before `gh` sees it, as `--tracker=` is; the epic's value decides whether it is required (`roadmapPlan`), never a list in this file.
 */
export const ROADMAP_FLAG = "--roadmap=";
/** The name of the cross-repository single-select field on the org projects (a11ign#928). Its OPTIONS are read from the project, never copied here. */
export const ROADMAP_FIELD = "Roadmap";

/**
 * The title this invocation would file, in every spelling `gh issue create` takes: `--title X`, `--title=X`, `-t X`, `-t=X`, `-tX`. The last one
 * given wins, as `gh` takes it. `null` when there is none (`--web`/`--editor` file nothing from argv): then there is no title to compare.
 * @param argv the filing command's arguments
 */
export function titleFromArgv(argv: string[]): string | null {
  let title = null;
  for (let argIndex = 0; argIndex < argv.length; argIndex++) {
    const arg = argv[argIndex];
    if (arg === "--title" || arg === "-t") title = argv[argIndex + 1] ?? title;
    else if (arg.startsWith("--title=")) title = arg.slice("--title=".length);
    else if (arg.startsWith("-t=")) title = arg.slice("-t=".length);
    else if (/^-t[^-=]/.test(arg)) title = arg.slice("-t".length);
  }
  return title;
}

/**
 * The comparison form of a title: surrounding space trimmed, inner runs of space collapsed, case folded.
 * @param title the title as typed
 */
const comparableTitle = (title: string): string => title.trim().replace(/\s+/g, " ").toLowerCase();

const OPEN_TITLE_READ_LIMIT = 200;

/**
 * The open row in `repo` whose title equals `title` (trimmed, case-folded), as `{ number }`; `null` when there is none; `"unreadable"` when GitHub could not be asked.
 * It is one `gh issue list` call, not a search, because a search spends the installation's allowance. It reads the newest rows, since the check exists for the second copy of a run launched twice; the price is that a twin older than the window is not seen.
 * A closed row is never asked for, because a reopened-and-refiled row is legitimate. An outage is `CANNOT_ASK`, never "no duplicate".
 * @param title the title the row would be filed with
 * @param repo the repository the row is filed in
 * @param run runs a `gh` command and returns its output
 */
export function openRowTitled(title: string, repo: string, run: (cmd: string, args: string[]) => string): { number: number; } | null | "unreadable" {
  try {
    return openRowAmongNewest(title, repo, run);
  } catch {
    return "unreadable";
  }
}

function openRowAmongNewest(title: string, repo: string, run: (cmd: string, args: string[]) => string): { number: number; } | null | "unreadable" {
  const open = newestOpenRows(repo, run);
  if (!Array.isArray(open)) return "unreadable";
  const wanted = comparableTitle(title);
  const hit = open.find((row) => typeof row?.title === "string" && comparableTitle(row.title) === wanted);
  return hit ? { number: Number(hit.number) } : null;
}

function newestOpenRows(repo: string, run: (cmd: string, args: string[]) => string) {
  const { argumentsRunOf, newestOpenRowsText } = rows();
  const ask = argumentsRunOf(run);
  return JSON.parse(readUnlessRefused({ what: `the ${OPEN_TITLE_READ_LIMIT} newest open rows of ${repo}`, run: ask,
    read: () => newestOpenRowsText({ repo, limit: OPEN_TITLE_READ_LIMIT, run: ask }) }));
}

export type Tracker = import("../project-config.ts").Tracker;
