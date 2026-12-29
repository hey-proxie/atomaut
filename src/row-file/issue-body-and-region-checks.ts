import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

import { acceptancePathsReason } from "../acceptance-commands/suite-and-checkout-commands/acceptance-path-existence.ts";
import { handRunAcceptanceReason } from "../acceptance-commands/suite-and-checkout-commands/checkout-tsx-and-token-refusals.ts";
import { labFetchPathReason } from "../acceptance-commands/suite-and-checkout-commands/lab-fetch-path-checks.ts";
import { extractAcceptanceSection } from "../acceptance-commands/suite-and-checkout-commands/pr-body-section-reading.ts";
import { cloneOfKey } from "../claim-stall/stall-causes-and-claim-readings.ts";
import { DISTINCT_FROM_FLAG } from "../duplicate-row.ts";
import { DEFECT_LABEL } from "../failures/defect-class-line.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { leakRefusalReason } from "../lib/leak-patterns.ts";
import { rows } from "../plugins/rows.ts";
import { builtInCheckoutOf } from "../project/built-in-checkout.ts";
import { HOME_CHECKOUT, homeProjectDeclaration } from "../project/project-config.ts";
import { regionPathTokens, splitRegionEntry } from "../region-paths/region-entries.ts";
import { declaresNoCommit } from "../region-paths/region-section.ts";
import { bareRstestRunReason, missingTemplateFields, wholeSuiteAcceptanceReason } from "../row-claim/template-fields-rule.ts";
import { declaredRegionFiles } from "../specs/region-paths.ts";
import { readUnlessRefused } from "../ticket-port/rows-by-label.ts";
import type { AbsentRegionTopDirectoryDependencies, BareKeyedRegionDependencies, BodyFlag, FileRefusalOptions, RowNumber, TopDirectoryEntry } from "./issue-body-and-region-checks.types.ts";
import { openCheckTranscriptRefusal } from "./issue-body-and-region-checks/open-check-transcript.ts";
import { isSpecBlockFlagSet, specBlockRefusal } from "./issue-body-and-region-checks/spec-block-reading.ts";
import { unreadableWaitReason } from "./issue-body-and-region-checks/waiting-and-blocked-by-checks.ts";
export { directoryRegionWarning, filingWarnings, malformedAcceptanceCommandWarning, quotedTestCountWarning, regionClosureWarning, slashlessDirectoryWarning, unrecognisedRegionWarning } from "./issue-body-and-region-checks/filing-warnings.ts";
export { openCheckTranscriptRefusal } from "./issue-body-and-region-checks/open-check-transcript.ts";
export { specBlockFlagOf, specBlockRefusal } from "./issue-body-and-region-checks/spec-block-reading.ts";
export { SpecUnreadable } from "./issue-body-and-region-checks/spec-unreadable.ts";
export { parseSpecYaml } from "./issue-body-and-region-checks/spec-yaml-reading.ts";
export { blockedByNumbers, blockedByRefusal, readBlocker, unreadableWaitReason } from "./issue-body-and-region-checks/waiting-and-blocked-by-checks.ts";


export const defaultRun = (command: string, arguments_: string[]): string => execFileSync(command, arguments_, { encoding: "utf8" });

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
  for (let argumentIndex = 0; argumentIndex < argv.length; argumentIndex++) {
    const flag = bodyFlagAt(argv, argumentIndex);
    if (flag !== undefined) return flag.body;
  }
  return null;
}

/**
 * The body an argument at `argumentIndex` gives, or `undefined` when that argument is not a body flag. `body` is null when a body flag names no readable text.
 * @param argv the arguments
 * @param argumentIndex the argument to read
 */
function bodyFlagAt(argv: string[], argumentIndex: number): BodyFlag | undefined {
  const argument = argv[argumentIndex];
  if (argument === "--body") return { body: argv[argumentIndex + 1] ?? null };
  if (argument.startsWith("--body=")) return { body: argument.slice("--body=".length) };
  if (argument.startsWith("--body-file=")) return { body: bodyFileText(argument.slice("--body-file=".length)) };
  if (argument !== "--body-file") return undefined;
  const path = argv[argumentIndex + 1];
  return { body: path ? bodyFileText(path) : null };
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
 * @param deps.topLevelState whether origin/main has the directory at its root, or null when git cannot say
 * @param deps.present whether a clone is on this disk
 * @param deps.act the command the refusal names: `promote` when a backlog row is promoted to Ready
 */
export function absentRegionTopDirectoryReason(body: string, { code = homeProjectDeclaration().code, trackerRepo: trackerRepository = homeProjectDeclaration().repo,
  checkoutOf = checkoutOfKey, topLevelState = repositoryHasTopLevelDirectory, present = existsSync, act = "file --ready" }: AbsentRegionTopDirectoryDependencies = {}): string | null {
  const reads = { code, trackerRepo: trackerRepository, checkoutOf, topLevelState, present, act };
  for (const token of regionPathTokens(body)) {
    const reason = absentTopDirectoryOfToken(token, reads);
    if (reason !== null) return reason;
  }
  return null;
}

type TopDirectoryReads = Required<NonNullable<Parameters<typeof absentRegionTopDirectoryReason>[1]>>;

/**
 * Reads one Region entry against its repository's clone. A clone that is not on this disk is skipped, as an undeclared one is, because the CI runner has no clone to read. A file at the root, which a backticked entry can be, names no directory.
 * @param token the Region entry, keyed or bare
 * @param reads the readers the check is given
 */
function absentTopDirectoryOfToken(token: string, reads: TopDirectoryReads): string | null {
  const { key, path } = splitRegionEntry(token);
  const repository = reads.code.find((entry) => entry.key === key);
  if (repository === undefined) return null;
  const checkout = reads.checkoutOf(key);
  if (checkout === null || !reads.present(checkout) || !path.includes("/")) return null;
  const top = path.split("/", 1)[0];
  const has = reads.topLevelState(checkout, top);
  if (has === null) return unreadableTopDirectoryReason({ token, top, repo: repository }, reads.act);
  return has ? null : missingTopDirectoryReason({ token, top, repo: repository }, reads);
}

function unreadableTopDirectoryReason({ token, top, repo }: TopDirectoryEntry, act: string): string {
  return `REFUSING to ${act} -- could not read origin/main of ${repo.repo} to see whether it has \`${top}/\`, so \`${token}\` `
    + "cannot be checked (#855). Fetch origin, then file again.";
}

function missingTopDirectoryReason({ token, top, repo }: TopDirectoryEntry, reads: TopDirectoryReads): string {
  const where = whereTopDirectoryIs({ top, repo }, reads);
  return `REFUSING to ${reads.act} -- the \`## Region\` names \`${token}\`, but ${repo.repo} (the repository this entry builds in) has no `
    + `top-level \`${top}/\`. The tracker is ${reads.trackerRepo}. ${where} (#855).`;
}

function whereTopDirectoryIs({ top, repo }: Omit<TopDirectoryEntry, "token">, { code, checkoutOf, topLevelState }: TopDirectoryReads): string {
  const holders = code.filter((other) => other.key !== repo.key).filter((other) => {
    const found = checkoutOf(other.key);
    return found !== null && topLevelState(found, top) === true;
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
export function repositoryHasTopLevelDirectory(checkout: string, top: string): boolean | null {
  try {
    return execFileSync("git", ["-C", checkout, "ls-tree", "--name-only", "origin/main", "--", top],
      { encoding: "utf8", env: sandboxGitEnvironment() }).trim() !== "";
  } catch {
    return null;
  }
}

/**
 * The `row-file:` refusal a check's reason makes, or `null` when the check passed (an empty reason passed).
 * @param reason the check's reason, empty when it passed
 */
const rowFileRefusalOf = (reason: string | null): string | null => (reason ? `row-file: ${reason}` : null);

const NO_BODY_REFUSAL = "row-file: no --body or --body-file (or --body-file -) found in these arguments -- this tool "
  + "cannot check a body it cannot read, so it refuses rather than filing one unchecked. Pass one of "
  + "them so the three required sections (Region, Acceptance, Open-check) can be checked before this "
  + "reaches GitHub.";

/**
 * Refuses a row body before `gh` files it, or returns `null` when every check passed. A leak is checked before the template shape, on its own facts, so it is refused whether or not the rest of the body is well-formed.
 * Presence is checked before content, because a missing section and a whole-suite command need different fixes. A command that can run but never pass, such as `rstest run` without the test's config, is refused as such. The fourth capability is refused beside the classifier whose verdict it moves earlier; this file owns only the call.
 * The path checks come last, because a whole-suite command names no path and must be refused for what it is, not for naming nothing; and a `runs/` path is never refused as absent, so nothing else would look at it.
 * @param body the row's body, or null when no body flag was given
 * @param options the checks' switches
 * @param options.specBlock whether the spec-block rule is on; absent, the project's flag decides
 */
export function fileRefusalReason(body: string | null, options: FileRefusalOptions = {}): string | null {
  if (body === null) return NO_BODY_REFUSAL;
  return shapeRefusal(body) ?? specAndCommandRefusal(body, options);
}

function shapeRefusal(body: string): string | null {
  const leak = leakRefusalReason(body);
  if (leak) return `row-file: ${leak}`;
  const missing = missingTemplateFields(body);
  if (missing.length > 0) return missingSectionsRefusal(missing);
  return unreadableWaitReason(body) ?? regionRefusalOf(body) ?? rowFileRefusalOf(acceptanceShapeRefusal(body));
}

function missingSectionsRefusal(missing: string[]): string {
  return `row-file: REFUSING to file -- missing ${missing.join(", ")}. The issue template requires all `
    + "three (Region, Acceptance, Open-check) but the web form that enforces that does not apply to "
    + "`gh issue create`. Add the missing section(s) as a `## <Field>` heading with real content under "
    + "it, then file again -- whoever claims this row later has less context than you have right now.";
}

function specAndCommandRefusal(body: string, options: FileRefusalOptions): string | null {
  const specBlock = (options.specBlock ?? isSpecBlockFlagSet()) ? specBlockRefusal(body) : null;
  if (specBlock) return `row-file: ${specBlock}`;
  return commandRefusal(body);
}

function commandRefusal(body: string): string | null {
  const wholeSuite = wholeSuiteAcceptanceReason(body, "row-file");
  if (wholeSuite) return wholeSuite;
  const bareRstest = bareRstestRunReason(body, "row-file");
  if (bareRstest) return bareRstest;
  const handRun = handRunAcceptanceReason(body, "row-file");
  if (handRun) return handRun;
  const paths = acceptancePathsReason(body, "row-file", { builtInCheckout: builtInCheckoutOf(body) ?? undefined });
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
 * `missingTemplateFields` checks only that the Acceptance heading exists, so this checks what the heading holds. The parser is called, never copied: which lines count as a header is `acceptance-commands.ts`'s rule, and a second copy here would drift from the one CI runs.
 * So this refuses exactly what that parser cannot read, `duplicate` and `missing`, and names the one-header forms that pass.
 * @param body the row's body
 */
export function acceptanceShapeRefusal(body: string): string | null {
  const section = extractAcceptanceSection(body);
  if (section.kind === "duplicate") return duplicateAcceptanceRefusal(section.occurrences.map((o) => `line ${o.line}: \`${o.text}\``).join("; "), section.occurrences.length);
  if (section.kind === "missing") {
    return "REFUSING to file -- the Acceptance section is present, but CI's acceptance parser finds nothing in it "
      + "(MISSING): no command under the heading, or `none` with no reason. Put a command under `## Acceptance` "
      + "in a fenced block, or write `## Acceptance: none — <reason>` with the reason stated.";
  }
  return null;
}

function duplicateAcceptanceRefusal(where: string, count: number): string {
  return `REFUSING to file -- the Acceptance section has ${count} headers, which CI's `
    + `acceptance parser reads as DUPLICATE and fails on: ${where}. Keep exactly one: \`## Acceptance: none — `
    + "<reason>` on the heading line itself, or a `## Acceptance` heading followed by a fenced command block.";
}

/**
 * A Region in a keyed repository must spell its key, or `pr-open` refuses every path of the PR that finishes the row. A bare path is read as the project's first repository's tree, so a row that names a keyed repository would have its paths read as outside the Region. Said here, while the filer still holds the row.
 * Only a stated repository is read, so a body that names none, or a prose mention of another repository, is never refused.
 * @param body the row's body
 * @param [deps] the seams the check is read with; absent, the real ones
 * @param deps.code the project's code repositories, each with its key and repo
 */
export function bareKeyedRegionReason(body: string, { code = homeProjectDeclaration().code }: BareKeyedRegionDependencies = {}): string | null {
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
  if (((declaredRegionFiles(body) ?? []).length > 0) || declaresNoCommit(body)) return null;
  return "REFUSING to file -- the `## Region` section names no file, and nothing says that is deliberate. "
    + "A Region naming no path reserves nothing under B4, so a row that simply FORGOT its paths is "
    + "indistinguishable from one that has none, and nobody can route around it. Either name the files "
    + "this row will change, or write `its deliverable is not a commit` in the Region section -- which is "
    + "the sentence #989's in-build rule already uses for a settings change, a ruling, or a measurement "
    + "posted on the row.";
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
  for (let argumentIndex = 0; argumentIndex < argv.length; argumentIndex++) {
    if (OWN_VALUE_FLAGS.has(argv[argumentIndex])) argumentIndex += 1;
    else if (!isOwnFlag(argv[argumentIndex])) kept.push(argv[argumentIndex]);
  }
  kept.push("--body", appendFiledBy(body, session));
  return kept;
}

const OWN_VALUE_FLAGS: ReadonlySet<string> = new Set(["--body", "--body-file", "--session"]);

function isOwnFlag(argument: string): boolean {
  const prefixes = ["--body=", "--body-file=", "--session=", TRACKER_FLAG, ROADMAP_FLAG, DISTINCT_FROM_FLAG];
  return prefixes.some((prefix) => argument.startsWith(prefix)) || argument === READY_FLAG || argument === ALLOW_SAME_TITLE_FLAG;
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
  for (let argumentIndex = 0; argumentIndex < argv.length; argumentIndex++) {
    const argument = argv[argumentIndex];
    if (argument === "--title" || argument === "-t") title = argv[argumentIndex + 1] ?? title;
    else if (argument.startsWith("--title=")) title = argument.slice("--title=".length);
    else if (argument.startsWith("-t=")) title = argument.slice("-t=".length);
    else if (/^-t[^-=]/.test(argument)) title = argument.slice("-t".length);
  }
  return title;
}

/**
 * The comparison form of a title: surrounding space trimmed, inner runs of space collapsed, case folded.
 * @param title the title as typed
 */
const comparableTitle = (title: string): string => title.trim().replaceAll(/\s+/g, " ").toLowerCase();

const OPEN_TITLE_READ_LIMIT = 200;

/**
 * The open row in `repository` whose title equals `title` (trimmed, case-folded), as `{ number }`; `null` when there is none; `"unreadable"` when GitHub could not be asked.
 * It is one `gh issue list` call, not a search, because a search spends the installation's allowance. It reads the newest rows, since the check exists for the second copy of a run launched twice; the price is that a twin older than the window is not seen.
 * A closed row is never asked for, because a reopened-and-refiled row is legitimate. An outage is `CANNOT_ASK`, never "no duplicate".
 * @param title the title the row would be filed with
 * @param repository the repository the row is filed in
 * @param run runs a `gh` command and returns its output
 */
export function openRowTitled(title: string, repository: string, run: typeof defaultRun): RowNumber | null | "unreadable" {
  try {
    return openRowAmongNewest(title, repository, run);
  } catch {
    return "unreadable";
  }
}

function openRowAmongNewest(title: string, repository: string, run: typeof defaultRun): RowNumber | null | "unreadable" {
  const open = newestOpenRows(repository, run);
  if (!Array.isArray(open)) return "unreadable";
  const wanted = comparableTitle(title);
  const hit = open.find((row) => typeof row?.title === "string" && comparableTitle(row.title) === wanted);
  return hit ? { number: Number(hit.number) } : null;
}

function newestOpenRows(repository: string, run: typeof defaultRun) {
  const { argumentsRunOf, newestOpenRowsText } = rows();
  const ask = argumentsRunOf(run);
  return JSON.parse(readUnlessRefused({ what: `the ${OPEN_TITLE_READ_LIMIT} newest open rows of ${repository}`, run: ask,
    read: () => newestOpenRowsText({ repo: repository, limit: OPEN_TITLE_READ_LIMIT, run: ask }) }));
}
