/**
 * Checks the records a pull request owes: its `Mutation:` record, its `## Measured` numbers, and the `Needs a person to merge` line a repository's first merge flow requires.
 */
import { type Section } from "../command-classes-and-declarations.ts";
import { extractSection } from "../suite-and-checkout-commands.ts";
import type { MeasuredScan, RecordInput, RecordVerdict } from "./mutation-measured-and-first-flow-records.types.ts";

const MUTATION_FILES_NAMED = 3;

const TEST_FILE_PATTERN = /(?:\.test\.(?:ts|tsx|mjs|cjs|js)|(?:^|\/)test_[^/]+\.py|_test\.py)$/;

/**
 * `added` is the subset the pull request adds (git's `A`, not `M` or `C`), since CI reads an Acceptance only from added files. A caller that predates it leaves it off, and the body is read as the fallback.
 */

/**
 * A missing record is printed, not failing: the line checks only that it exists, never that a mutant ran, so failing it failed pull requests on paperwork. A diff that cannot be read is UNCHECKED rather than a failure, since a job red on a git hiccup blocks the queue for a reason no author can fix. A duplicate header fails, since it is a malformed body, not an omission. The diff is read from git, not the body, because a body is the author's own claim about what changed. This job never runs a `Mutation:` command, so it can say only that the line exists, never that a mutant ran. An inline placeholder comment is the template's own, not a record.
 * @param given the pull request's body and its diff reading
 * @param given.body the pull request's body text, or null or undefined when it was not read
 * @param given.diff the files the diff changes, or why it could not be read
 */
export function mutationRecordReport({ body, diff }: RecordInput): RecordVerdict {
  if (!diff.ok) return { ok: true, line: `MUTATION: UNCHECKED -- could not read the diff (${diff.why}); `
    + "a PR that changes a test still owes a `Mutation:` record" };
  const tests = testFilesAmong(diff.files);
  if (tests.length === 0) return { ok: true, line: "MUTATION: NOT REQUIRED -- no test file in the diff" };
  const section = extractMutationSection(body);
  if (section.kind === "none") return { ok: true, line: `MUTATION: NONE -> ${section.reason}` };
  if (section.kind === "commands" && section.commands.some((line) => line.replaceAll(/<!--.*?-->/g, "").trim())) return { ok: true, line: `MUTATION: RECORDED (${tests.length} test file(s) in the diff)` };
  if (section.kind === "duplicate") return { ok: false, line: "MUTATION: DUPLICATE -- more than one `Mutation:` header; keep one" };
  return missingMutationLine(tests);
}

function missingMutationLine(tests: string[]): RecordVerdict {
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
const MEASURED_HEADING = /^\s*#{1,6}\s*Measured\s*(?:[:\u{2014}\u{2013}-].*)?$/iu;

const ANY_HEADING = /^\s*#{1,6}\s+\S/;

const FENCE_LINE = /^\s*```/;

const PROMPTED_COMMAND = /^\s*\$\s+\S/;

const UNPROMPTED_COMMAND = /^\s*(?:pnpm|npx|npm|node|git|gh|grep|rg|sed|awk|cat|ls|find|python3?|bash|sh|wc)\b/;

/**
 * A number in a PR body is read only under a declared `## Measured` section, since a machine cannot find "the numbers" in prose, and a scan that guessed would refuse honest bodies and miss dishonest ones. The absence of the section is not a refusal, since it is the reviewer's cue that the body claims no measurement. It removes the defect of a figure with no run beside it, and certifies no more: it cannot tell a pasted run from an invented pair.
 * @param body the pull request's body text, or null or undefined when it was not read
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- null is a value callers pass, and a default parameter would leave it as null rather than reading it as ""
export function measuredSectionReport(body: string | null | undefined): RecordVerdict {
  const sections = measuredSections(body ?? "");
  if (sections.length === 0) return { ok: true, line: "MEASURED: NOT DECLARED -- the body claims no measurement" };
  if (sections.length > 1) return { ok: false, line: "MEASURED: DUPLICATE -- more than one `## Measured` section; keep one" };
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
  const fences = section.join("\n").match(/```[\s\S]*?```/g) ?? [];
  for (const fence of fences) {
    if (doesFenceHaveCommandPair(fence)) return true;
  }
  return false;
}

function doesFenceHaveCommandPair(fence: string): boolean {
  const lines = fence.split("\n").slice(1, -1).filter((line) => line.trim() !== "");
  for (let i = 0; i < lines.length - 1; i += 1) {
    if (isCommandLike(lines[i]) && !isCommandLike(lines[i + 1])) return true;
  }
  return false;
}

function isCommandLike(line: string | undefined): boolean {
  return line !== undefined && (PROMPTED_COMMAND.test(line) || UNPROMPTED_COMMAND.test(line));
}

/**
 * The body of every `## Measured` heading, each up to the next heading outside a fence, since a `# comment` line inside a fenced block is shell text, not a heading.
 * @param body the pull request's body text
 */
function measuredSections(body: string): string[][] {
  const sections: string[][] = [];
  let state: MeasuredScan = { inFence: false, current: null };
  for (const line of linesOutsideComments(body)) state = measuredLineStep(line, state, sections);
  return sections;
}

function measuredLineStep(line: string, state: MeasuredScan, sections: string[][]): MeasuredScan {
  if (!state.inFence && isSectionHeading(line)) return { inFence: state.inFence, current: openedSection(line, sections) };
  state.current?.push(line);
  return { inFence: FENCE_LINE.test(line) ? !state.inFence : state.inFence, current: state.current };
}

function isSectionHeading(line: string): boolean {
  return [MEASURED_HEADING, ANY_HEADING].some((heading) => heading.test(line));
}

function linesOutsideComments(body: string): string[] {
  return body.replaceAll(/<!--[\s\S]*?-->/g, "").split(/\r\n|\r|\n/);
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
// eslint-disable-next-line unicorn/prefer-default-parameters -- null is a value callers pass, and the destructured default would leave it as null rather than reading it as ""
export function firstMergeFlowReport({ body, diff }: RecordInput): RecordVerdict {
  if (!diff.ok) return { ok: true, line: `FIRST-FLOW: UNCHECKED -- could not read the diff (${diff.why}); a pull request that adds ${FIRST_FLOW_FILES.join(" or ")} owes a \`Needs a person to merge:\` line` };
  if (diff.added === undefined) return { ok: true, line: "FIRST-FLOW: UNCHECKED -- the diff does not say which files it adds" };
  const added = FIRST_FLOW_FILES.find((file) => diff.added?.includes(file));
  if (added === undefined) return { ok: true, line: `FIRST-FLOW: NOT REQUIRED -- the diff adds no ${FIRST_FLOW_FILES.join(" or ")}` };
  return NEEDS_A_PERSON_LINE.test(body ?? "") ? { ok: true, line: "FIRST-FLOW: DECLARED -- the body says a person merges it" }
    : { ok: false, line: `FIRST-FLOW: MISSING -- this pull request adds ${added}, the repository's first merge flow, so no bot exists to merge it. Its body says so on a line of its own: \`Needs a person to merge: <why>\`` };
}
