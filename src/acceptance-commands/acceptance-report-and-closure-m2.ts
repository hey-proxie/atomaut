/**
 * Split out of `src/acceptance-commands/acceptance-report-and-closure.ts` so every part stays within 500 lines (max-lines burndown, module 37 declarations).,Moved: BodyReportInput, CLOSES_LIST_PATTERN, CLOSES_LIST_PATTERN_GLOBAL, CLOSES_MENTIONED_PATTERN, CLOSES_NONE_PATTERN, CLOSES_REF, CLOSES_REF_GLOBAL, CLOSES_UNREAD_TAIL, DiffReading, FIRST_FLOW_FILE, MERGE_PARENTS, MUTATION_FILES_NAMED, NEEDS_A_PERSON_LINE, REPO_QUALIFIER, TEST_FILE_PATTERN, acceptanceReport, acceptanceSourceOf, changedFilesOfThisPullRequest, ciClosesReport, closedRowsOf, closesDeclarationReport, closesReferences, duplicateSectionLine, duplicatesTheTsJob, extractClosesDeclaration, extractMutationSection, listedClosesDeclaration, mergeCommitDiff, mutationRecordReport, oneLine, openedSection, prAuthorFromEnv, refutationReport, rowLabelsFromEnv, runForReal, testFilesAmong, wholeSuiteNote. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { changedFiles } from "../lib/changed-files.ts";
import { resolveAcceptanceSource, type AcceptanceSource } from "../acceptance-file.ts";
import { CLOSES_FIELD } from "../project-vocabulary.ts";
import { DEFAULT_KEYWORDS } from "../plugins/contracts/tracker.ts";
import { namedTicketClosesReport } from "../ticket-mode/ticket-references.ts";
import {
  handRunDeclaration, handRunEvidence, hasFullHistoryDeclaration, jobCapabilities,
  type ClosesDeclaration, type ClosesReference, type JobCapabilities, type Section,
} from "./command-classes-and-declarations.ts";
import {
  extractAcceptanceSection, extractSection, runAcceptanceCommand,
} from "./suite-and-checkout-commands.ts";
import {
  MEASURED_HEADING, anyCommandUsesHistory, extractRefutationSection, runSectionCommands,
} from "./acceptance-report-and-closure-m1.ts";

/**
 * THE VERDICT, driven by an injectable `run` so every outcome (including a real exit code) is testable
 * without a subprocess. `run` returns the exit code; it is never asked to interpret one.
 *
 * `Acceptance:` is mandatory -- its absence is the MISSING verdict this whole job exists to catch.
 * `Refutation:` is optional (#438): most PRs demonstrate nothing refusing, so its absence just means
 * there is nothing more to run, never a failure in its own right. A DUPLICATE of either (#540) fails the
 * job exactly like MISSING does -- an ambiguous body is not one this parser should guess at.
 *
 *
 *
 * @param body the pull request's body text, or null or undefined when it was not read
 * @param run runs one acceptance command and returns its exit code; it is never asked to interpret one
 * @param [deps] forwarded
 *   to `classifyCommand` (#446/#510) -- `commandExists` defaults to the real `$PATH` check; `capabilities`
 *   defaults to `jobCapabilities(body)`, so `main()` needs no changes at all to pick up the real job's
 *   environment, and a test overrides either to stay independent of what happens to be true of the machine
 *   or body the suite runs against.
 * @param deps.commandExists whether a token is an executable, defaulting to the real `$PATH` check
 * @param deps.capabilities the job's capabilities, defaulting to `jobCapabilities(body)`
 */
export function acceptanceReport(body: string | null | undefined, run: (command: string) => number, deps: { commandExists?: (token: string) => boolean; capabilities?: JobCapabilities; } = {}): { ok: boolean; lines: string[]; } {
  // #2099: `handRun` is read from the body and is NOT overridable by `deps` -- unlike `capabilities`,
  // which a test overrides to exercise a job it is not running in. The declaration is a fact the body
  // states about itself, and a caller that could pass one the body does not carry could report `NOT RUN`
  // for a row that never declared anything.
  // #2118: `handRunEvidence` is read the same way and for the sharper version of the same reason. It is
  // the one field here that decides whether a POSITIVE claim about work a human performed is believed, so
  // a caller able to supply it could report a run as evidenced by text that is in no body at all.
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
  // #497's OWN STATED BOUNDARY: "a PR carrying `History: full` and no historical fixture is asking for
  // something it does not use -- worth a warning, not a refusal, since the cost is only time." So this
  // never touches `ok` -- the one thing it must not become is a flag people add to make a red check green,
  // and a warning that could fail the job would be exactly that in the other direction.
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
  // refutation.kind === "missing" -> nothing to report; the section is optional.
  if (refutation.kind !== "commands") return { ok: true, lines: [] };
  return runSectionCommands(refutation.commands, run, { prefix: "REFUTATION", isPass: (code) => code !== 0, ...deps });
}

/**
 * #540: the report line for a DUPLICATE section -- every occurrence's line number and raw text, so an
 * author can find and consolidate them without re-reading the whole body to work out where "the" header
 * even is anymore. Shared between `Acceptance:` and `Refutation:` for the same reason `runOneCommand` is:
 * one wording, never two independently-drifting ones.
 */
function duplicateSectionLine(prefix: "ACCEPTANCE" | "REFUTATION", section: { occurrences: { line: number; text: string; }[]; }): string {
  const named = section.occurrences.map((o) => `line ${o.line}: "${o.text}"`).join(", ");
  return `${prefix}: DUPLICATE -- ${section.occurrences.length} sections found (${named}) -- consolidate `
    + "into one; this parser refuses to guess whether you meant to run every one of them (see this file's "
    + "own header comment for why #540 is not #527's remedy)";
}

// #471: A PR MUST DECLARE WHAT IT CLOSES, and an unrecognised body must not read as an honest opt-out.
// #468 -- the first merge armed under the PAT -- proved the pipeline works and produced this gap in the
// same run: `close-rows` correctly closed nothing, because the PR body declared nothing, and A0's own row
// stayed open while the work that closes it landed on main. The fix is the same shape #446 already built
// for `Acceptance:` -- "nobody wrote one" and "this deliberately has none" must read as different states --
// applied to the other half of the body.
//
// `Closes: none` with NO reason is MALFORMED, never folded into the opt-out -- the identical rule
// `extractSection`'s own `noneMatch` applies to `Acceptance:`, reused rather than re-derived.
//
// NEVER INFERS. Guessing the row from a branch name or a title would close the wrong issue the day the
// guess is wrong, and a wrongly-closed row is worse than an open one -- it leaves work that looks done.
// The declaration is the author's, in the body, or this reports MISSING/MALFORMED and the job fails.
const CLOSES_NONE_PATTERN = new RegExp(`\\b${CLOSES_FIELD}:\\s*none\\b([^\\n]*)`, "i");

// #2617 (child 3b of #69): A ROW CAN BE NAMED ACROSS REPOSITORIES -- `Closes owner/repo#7`, the form a layer repository's
// pull request uses for a row that lives in the project's tracker (ADR 0040, decision 2). Measured by RUNNING this parser on it
// before the change: `Closes owner/repo#7` read MALFORMED, because the list pattern wanted `#` straight after the word, so a
// layer PR could not have declared its row at all. The qualifier is `owner/name` exactly (the two halves `project-config.ts`
// accepts), and NOTHING ELSE is a qualifier: `owner#7`, `owner/#7`, `a/b/c#7` and `owner/repo#` are each still malformed.
const REPO_QUALIFIER = "[A-Za-z0-9_.-]+\\/[A-Za-z0-9_.-]+";

const CLOSES_REF = `(?:${REPO_QUALIFIER})?#\\d+`;

const CLOSES_LIST_PATTERN = new RegExp(`\\b${CLOSES_FIELD}:?\\s*(${CLOSES_REF}(?:\\s*(?:,|and)\\s*${CLOSES_REF})*)`, "i");

const CLOSES_REF_GLOBAL = new RegExp(`(?:(${REPO_QUALIFIER}))?#(\\d+)`, "g");

// What follows a list the pattern stopped at: a `,`/`and` and then something with a `#` in it that the pattern could not read is a
// reference that was TRIED and got wrong (`Closes #7, a11ign#8`). Reading the list up to it and dropping it would report a row
// fewer than the author named, silently; prose after a comma (`Closes #7, and updates the docs`) has no `#` and is left alone.
const CLOSES_UNREAD_TAIL = /^\s*(?:,|and)\s*([A-Za-z0-9_./-]*#\S*)/i;

// #527: GLOBAL, because an author writing `Closes #510` on one line and `Closes #497` on another -- a
// form GitHub itself accepts and closes both for -- is a SECOND, independent match of the same pattern,
// not a continuation of the first. `CLOSES_LIST_PATTERN` stays singular (`.exec()` reads naturally as
// "does this line have one"); this is the walk that must never stop after the first hit.
const CLOSES_LIST_PATTERN_GLOBAL = new RegExp(CLOSES_LIST_PATTERN.source, `${CLOSES_LIST_PATTERN.flags}g`);

const CLOSES_MENTIONED_PATTERN = new RegExp(`\\b${CLOSES_FIELD}\\b`, "i");

/**
 * THE `closes` REPORT CI RUNS (A11-127): a row's declaration, as `closesDeclarationReport` reads it, or a ticket's. A ticket-mode pull request has no GitHub row
 * to close, and names its ticket as the tracker's words do: `Closes A11-127` when it completes the ticket, `Refs A11-127` and a `Partial:` line when it does not.
 * That is the grammar `pr:open` already holds a ticket's body to (`ticketClosesReport`), read with the tracker's default words, since CI holds no tracker and so
 * accepts any ticket-shaped name. A body whose row declaration reads ok is reported exactly as before; a body that names a ticket is judged as a ticket's. A body
 * that names neither keeps `closesDeclarationReport`'s MISSING or MALFORMED. A row's `Closes: none — <reason>` declares no row to close, and a ticket's partial body carries it (HEY-185): when the body
 * also names a ticket, the ticket's grammar judges it. `extractClosesDeclaration` is not changed: the readers that close or compare GitHub
 * rows still see a ticket's name as no row.
 */
export function ciClosesReport(body: string | null | undefined): { ok: boolean; line: string; } {
  const row = closesDeclarationReport(body);
  if (row.ok && !row.line.startsWith("CLOSES: NONE")) return row;
  const ticket = namedTicketClosesReport(body ?? "", DEFAULT_KEYWORDS);
  return ticket === null ? row : { ok: ticket.ok, line: ticket.lines.join(" ") };
}

/**
 * THE VERDICT. `ok: false` on both MISSING and MALFORMED -- deliberately the same boolean, because both
 * mean this job cannot tell what the PR closes, and a job that fails on one but not the other invites an
 * author to reach for the vaguer of the two whenever the precise one is inconvenient.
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

// #2305: A PR THAT ADDS OR CHANGES A TEST MUST CARRY A `Mutation:` RECORD, or `Mutation: none -- <reason>`.
// `ceo`'s ruling, 2026-09-24: 11 of 46 first-review refusals over the 80 most recent merged PRs were "the
// test passes without testing its claim", each found by a reviewer running a mutant the author never ran.
// The template already had the line and NOTHING READ IT.
//
// AMENDED (a11ign/a11ign#3282, decided on #3213): A MISSING RECORD IS PRINTED, NOT FAILING. A check that the line EXISTS is
// paperwork, and it failed pull requests for it (8 of the 9 acceptance failures sampled on #928). The project now posts the
// survivors of a machine-chosen mutant set as a comment. The line is still printed, so the omission stays visible; a
// DUPLICATE header still fails, because that is a body this parser cannot read as one record.
//
// SHAPE, NOT EXECUTION. This job still never runs a `Mutation:` command (see the SCOPED TO `Acceptance:`
// ONLY note above; `pr:open` runs it on the author's machine and only WARNS, #2307). What it certifies is
// that the line EXISTS -- the cheap half. It cannot say a mutant ran, and must not be read as saying so.
//
// `Mutation: none -- <reason>` is the escape hatch; a reasonless `none` reads as MISSING, the same distinction as
// `Closes: none` and `Acceptance: none`: "nobody wrote one" and "deliberately none" stay different states.
// `extractSection` already reads a reasonless `none` as MISSING, so this needs no dialect of its own.
//
// THE DIFF IS READ FROM GIT, NOT FROM THE BODY. A body is the author's own claim about what changed.
const MUTATION_FILES_NAMED = 3;

const MERGE_PARENTS = 2;

const TEST_FILE_PATTERN = /(?:\.test\.(?:ts|tsx|mjs|cjs|js)|(?:^|\/)test_[^/]+\.py|_test\.py)$/;

/**
 * `added` is the subset the pull request ADDS (git's `A`, not `M` or `C`): the only files CI reads an Acceptance from (ADR 0044). A caller that
 * predates it leaves it off and reads the body, the fallback; an UNREADABLE diff is the `ok: false` arm, which says so.
 */
export type DiffReading = { ok: true, files: string[], added?: string[] } | { ok: false, why: string };

/**
 * THE VERDICT for `Mutation:`. Four outcomes, and a MISSING record is no longer one that fails (a11ign/a11ign#3282, decided
 * on #3213): no test in the diff (nothing owed), a record present, a record MISSING (PRINTED, NOT FAILING), a duplicate
 * header (fails: that is a malformed body, not an omission), and a diff this job COULD NOT READ -- UNCHECKED, loud, and
 * not a failure, because a job that goes red on a git hiccup blocks the queue for a reason no author can fix and trains
 * them to reach for the escape hatch.
 *
 * WHY MISSING STOPPED FAILING. It checked that a LINE EXISTED, never that a mutant ran, so it failed a pull request on
 * paperwork. The project's `mutation-comment.yml` now runs a machine-chosen mutant set on the lines the pull request
 * added and posts the survivors as a comment; the line stays, printed, so the omission is still visible to a reviewer.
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
  // An inline `Mutation: <!-- what you broke -->` is the template's own placeholder, not a record.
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
 */
export function testFilesAmong(paths: string[]): string[] {
  return paths.filter((path) => TEST_FILE_PATTERN.test(path));
}

/**
 * #2307: the `Mutation:` section, read by the ONE section parser rather than a fourth copy of it -- this
 * file's header says to read it before adding a section reader. This job still never RUNS it (see the
 * SCOPED TO `Acceptance:` ONLY note above); the reader is for `pr-open.ts`, which runs it on the AUTHOR's
 * machine, where the objection to executing a mutation on a shared runner does not apply.
 */
export function extractMutationSection(body: string | null | undefined): Section {
  return extractSection("Mutation", body);
}

export function openedSection(line: string, sections: string[][]): string[] | null {
  if (!MEASURED_HEADING.test(line)) return null;
  const section: string[] = [];
  sections.push(section);
  return section;
}

/** The files a repository's merge flow starts with (A11-291): the arm bot of the public repositories' flow, and the merge bot of a private repository's, which has no ruleset to arm for. A pull request that ADDS one installs the repository's first merge flow. */
export const FIRST_FLOW_FILE = ".github/workflows/auto-arm.yml";

/** The line a body carries to say a person merges it: `Needs a person to merge: <why>`, on a line of its own. */
export const NEEDS_A_PERSON_LINE = /^Needs a person to merge:[ \t]*\S/m;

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

/**
 * ADR 0044: THE SOURCE THE `Acceptance:` FAMILY IS READ FROM, resolved once per input. The file the pull request ADDS under `.acceptance/` when
 * it adds one, else the body. A caller that resolved it already (`checkBody` does, to leak-check the file's text) hands it in.
 */
export function acceptanceSourceOf({ body, diff, acceptance, readFile = (path) => readFileSync(path, "utf8"), author, resolveSource = resolveAcceptanceSource }: BodyReportInput): AcceptanceSource {
  if (acceptance !== undefined) return acceptance;
  return resolveSource({ body, added: diff.ok ? (diff.added ?? []) : undefined, read: readFile, author });
}

/**
 * The files THIS pull request adds or changes, read from the merge commit `actions/checkout` builds for a
 * `pull_request` event: its first parent is the base, so `HEAD^1..HEAD` is the PR's own diff and not
 * whatever the base did since. The checkout is depth 1, so the parent is fetched when it is missing. A HEAD that is not
 * a merge commit would show only its LAST commit and under-read the PR, so it is UNREADABLE, not guessed at.
 * Deleted files are excluded: there is no test left to owe a mutant.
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

function mergeCommitDiff(git: (...args: string[]) => string, cwd: string): DiffReading {
  const parentCount = () => git("rev-list", "--parents", "-n", "1", "HEAD").trim().split(/\s+/).length - 1;
  // A depth-1 checkout has cut HEAD's parents off; ask for one more level only when they are missing, so
  // a complete clone (`History: full`, a local run) never spends a fetch it does not need.
  if (parentCount() < MERGE_PARENTS) git("fetch", "--deepen=1", "origin");
  // agent-org#1524: a merge commit that has lost its parents is a SUPERSEDED one that GitHub's merge ref still names; a rerun checks it out again, so the reader says what to do.
  if (parentCount() < MERGE_PARENTS) return { ok: false, why: "the merge commit this run checked out is not a parent-bearing merge: re-push or update the branch; a rerun reuses it" };
  // Through the one reader of "which paths changed" (#939): with renames detected a moved test file
  // lists only where it WENT. `--no-renames` reads a move as delete + add, and the add is what ACMR keeps.
  const files = changedFiles(["--diff-filter=ACMR", "HEAD^1", "HEAD"], { repoRoot: cwd });
  return { ok: true, files, added: changedFiles(["--diff-filter=A", "HEAD^1", "HEAD"], { repoRoot: cwd }) };
}

/**
 * Runs a command for real, via a shell (these are arbitrary shell strings out of a PR body, potentially
 * carrying flags/pipes/quoting -- the same trust boundary `merge-guard.ts`'s `--ci-gate` and this
 * project's other CI-invoked scripts already accept, contained by `pull_request`'s read-only token and
 * fork checkout rather than by refusing shell syntax). #859: in the worktree, by `runAcceptanceCommand`.
 */
export function runForReal(command: string): number {
  return runAcceptanceCommand(command);
}

/**
 * agent-org#666: THE PULL REQUEST'S AUTHOR, FROM `PR_AUTHOR` ALONE. One opaque string from the environment, never argv (as `PR_BODY` is not) and
 * never read from the body, a label or a branch name, which the author controls. Unset or empty is `undefined`, so "no author given" and "an
 * author" are never one value.
 */
export function prAuthorFromEnv(env: NodeJS.ProcessEnv): string | undefined {
  return env.PR_AUTHOR ? env.PR_AUTHOR : undefined;
}

/**
 * #4123: the rows the body's `Closes` names, none for `Closes: none`, missing or malformed (the `closes` report refuses those itself).
 */
export function closedRowsOf(body: string): { repo: string | null; number: number; }[] {
  const declaration = extractClosesDeclaration(body);
  return declaration.kind === "closes" ? closesReferences(declaration) : [];
}

/**
 * Pure. Never infers a row from anything but the words the author wrote.
 *
 * Three shapes, and only three: `Closes #451` (also `Closes #451, #452`), `Closes: none — <reason>` (a
 * deliberate opt-out, reason required), and neither -- MISSING. A fourth shape exists and must not be
 * folded into any of those: the word "Closes" present but unparseable (prose with no number, or a number
 * that isn't digits) is MALFORMED, distinct from MISSING for the same reason `Acceptance:`'s own malformed
 * "none" is distinct from silence -- a check that cannot tell "wrote something wrong" from "wrote nothing"
 * cannot tell an author who tried from one who never noticed the field.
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
  // #527: EVERY match, not the first. `.exec()` once made `Closes #510\nCloses #497` report only #510 --
  // both close for real (`close-rows-for-merged-pr.ts` reads GitHub's own `closingIssuesReferences`,
  // never this regex), so the gate was silently under-reporting a fact GitHub and this file both see.
  const listMatches = [...text.matchAll(CLOSES_LIST_PATTERN_GLOBAL)];
  if (listMatches.length > 0) return listedClosesDeclaration(text, listMatches);
  if (CLOSES_MENTIONED_PATTERN.test(text)) {
    return { kind: "malformed",
      detail: "mentions \"Closes\" but names no `#<number>` and no `none — <reason>` opt-out" };
  }
  return { kind: "missing" };
}

function listedClosesDeclaration(text: string, listMatches: RegExpExecArray[]): ClosesDeclaration {
  const unread = listMatches.map((match) => CLOSES_UNREAD_TAIL.exec(text.slice(match.index + match[0].length))?.[1]);
  const first = unread.find((token) => token !== undefined);
  if (first !== undefined) return { kind: "malformed", detail: `\`${first}\` is not a row reference: write \`#<number>\` or \`owner/repo#<number>\`` };
  const references = listMatches.flatMap((match) =>
    [...match[1].matchAll(CLOSES_REF_GLOBAL)].map((m) => ({ repo: m[1] ?? null, number: Number(m[2]) })));
  const numbers = references.map((reference) => reference.number);
  // A body that names only bare rows returns EXACTLY what it always did; `references` appears only when a repository was named.
  return references.some((reference) => reference.repo !== null) ? { kind: "closes", numbers, references } : { kind: "closes", numbers };
}

/**
 * #2617: every row a `closes` declaration names, WITH the repository each lives in -- `repo` null for a bare `#N`, which is the pull
 * request's OWN repository's. A declaration that never named a repository has no `references`, so they are built from `numbers`.
 */
export function closesReferences(declaration: { kind: "closes"; numbers: number[]; references?: ClosesReference[]; }): ClosesReference[] {
  return declaration.references ?? declaration.numbers.map((number) => ({ repo: null, number }));
}

/**
 * #4123: THE LABELS CI'S ACCEPTANCE STEP IS GIVEN, NOT ONES IT FETCHES. That step runs the author's own command and is tracker-less on purpose
 * (`reusable-acceptance.yml`: no `GH_TOKEN`), so it cannot ask GitHub. A step BEFORE it, which runs no author code, may write
 * `ACCEPTANCE_ROW_LABELS={"owner/repo#7":["defect",...]}`; with none set there is no reader, and the class report says NOT CHECKED rather than pass.
 * A row the map does not name THROWS, so a half-filled map is UNKNOWN for that row and not "no defect label".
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

export function oneLine({ ok, line }: { ok: boolean; line: string; }) {
  return { ok, lines: [line] };
}
