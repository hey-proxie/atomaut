/**
 * This file is a leaf: `node:` builtins and relative imports only, and the relative imports are a type and the leaves in `spec-lint/`. `work-gate.ts` imports it before any `pnpm install` or build, so a package import here would break the gate on a fresh checkout.
 */
import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import type { Question, ScoreLevels } from "../decisions/decision-provider.types.ts";
import { parseSpec, quoteAfter, type SpecMap, type SpecValue } from "../spec-lint/spec-block-parser.ts";

export { parseSpec, type ParseResult, type SpecMap, type SpecValue } from "../spec-lint/spec-block-parser.ts";
export {
  SPEC_FIELDS, UNDERSPECIFIED_DAILY_LIMIT, UNNAMED_FIELD, fieldOf, underspecifiedLines, underspecifiedReading, underspecifiedStops,
  type UnderspecifiedReading, type UnderspecifiedStop,
} from "../spec-lint/underspecified-stops.ts";

/**
 * The flag in `.agent-org/project.json`, OFF when it is absent. The caller asks the flag, and nothing in this file reads it.
 */
export const SPEC_LINT_FLAG = "rows.specLint";

/**
 * `rows.specLint` of a project declaration's TEXT: on only when exactly `true`, so absent, unreadable and mistyped are all OFF. OFF is the flag's own meaning of
 * "I could not tell", because a lint that refuses promotions on a declaration it could not read would stop the board for a typo.
 *
 * @param declarationText the text of the project declaration
 */
export function specLintFlagOf(declarationText: string): boolean {
  try {
    return JSON.parse(declarationText)?.rows?.specLint === true;
  } catch {
    return false;
  }
}


const SPEC_FENCE = /^```spec[ \t]*\r?\n([\s\S]*?)^```[ \t]*$/gm;


/** The refusals the row names, one rule each. `unreadable`, `multiple-blocks` and `missing` are the structure the lint needs before it can ask any of them. */
export type Rule = "unreadable" | "multiple-blocks" | "missing" | "file-absent" | "no-assertion" | "run-not-executable" | "run-misses-tests"
  | "vague" | "too-many-files" | "too-many-subsystems" | "empty-out-of-scope";
export type Finding = { field: string; rule: Rule; message: string };
/** `findings` refuse. `unchecked` is what could not be ASKED (a checkout that is not there): it is reported and never refuses, and it is never folded into `findings`. */
export type LintResult = { findings: Finding[]; unchecked: Finding[] };

/** The three facts the lint asks the machine. `null` is "could not tell" in each, and is never read as `false`. */
export type LintDeps = {
  /** `path` may carry a Region-style `repo:` prefix. */
  fileExists: (path: string) => boolean | null;
  onPath: (executable: string) => boolean | null;
  /** Does `command` PARSE as shell, without running it. */
  shellParses: (command: string) => boolean | null;
};

/** More than this is a row to split: each file is a thing a worker must hold in mind, and the study's Haiku runs failed on breadth. */
export const MAX_FILES = 6;
export const MAX_SUBSYSTEMS = 1;

/** `errors` and `examples` are VERBATIM output, so the vague-phrase scan leaves them alone: an `etc.` inside a pasted message is the message's. */
const VERBATIM_FIELDS = new Set(["errors", "examples"]);

const finding = (field: string, rule: Rule, message: string): Finding => ({ field, rule, message });

const isMap = (value: SpecValue | undefined): value is SpecMap => typeof value === "object" && value !== null && !Array.isArray(value);
const isBlank = (value: SpecValue | undefined): boolean => value === undefined || value === null || (typeof value === "string" && value.trim() === "")
  || (Array.isArray(value) && value.length === 0);

type Listed = { field: string; path: string; isNew: boolean };
type Report = LintResult & { deps: LintDeps };

const REPO_PREFIX = /^([A-Za-z0-9_.-]+):(?!\/)/;

/** A `then` is an assertion only when it names a VALUE a test can compare: a quoted string, a code span, a number, or null/true/false/empty. */
const CONCRETE_VALUE = /`[^`]+`|"[^"]+"|'[^']+'|\b\d+\b|\b(?:null|undefined|true|false|empty)\b|\[\s*\]|\{\s*\}/i;

const SHELL_BUILTINS = new Set(["cd", "export", "set", "test", "[", "true", "false", "exit", "source", ".", "echo", "pushd", "popd", "unset", "time"]);
const MAX_SHELL_NESTING = 2;

const SHELL_C = /^(?:ba)?sh\s+-c\s+(['"])([\s\S]*)\1$/;

/**
 * The phrases the row names. `handle edge cases` is allowed when it is followed by a colon and the cases, which is what "without a list" means; the other
 * three are never a spec, because each stands where the thing itself should be.
 */
const VAGUE_PHRASES: readonly { name: string; pattern: RegExp }[] = Object.freeze([
  { name: "TBD", pattern: /\bTBD\b/i },
  { name: "etc.", pattern: /\betc\b\.?/i },
  { name: "as appropriate", pattern: /\bas appropriate\b/i },
  { name: "handle edge cases", pattern: /\bhandle (?:the |all )?edge[- ]cases?\b(?!\s*:\s*\S)/i },
]);

/**
 * THE REFUSAL AT PROMOTION, in the wording `row-file`'s `promoteRefusalReason` uses, or `null` when the spec is clean (or the row has no block and `requireBlock` is not set).
 * `requireBlock` is the caller's: a decomposition, investigation or fleet row has no spec block and is exempt by saying nothing, so only a caller that KNOWS the row is a build row may ask for one.
 *
 * @param body the row's body text, or null
 * @param issueNumber the row's number
 * @param options the lint's three machine answers, and the caller's choices
 * @param options.deps the lint's three machine answers
 * @param options.requireBlock whether a row with no `spec` block is refused
 */
export function specLintRefusalReason(body: string | null, issueNumber: number, options: { deps: LintDeps; requireBlock?: boolean }): string | null {
  const { deps, requireBlock = false } = options;
  const result = lintRowBody(body ?? "", deps);
  if (result.status === "none") {
    return requireBlock ? `row-file: REFUSING to promote -- #${issueNumber} is a build row and carries no fenced \`spec\` block. Nothing was changed.` : null;
  }
  if (result.findings.length === 0) return null;
  const lines = result.findings.map((one) => `  - ${one.field} (${one.rule}): ${one.message}`);
  const unchecked = result.unchecked.length === 0 ? [] : ["  Could not be checked, which is not a refusal:", ...result.unchecked.map((one) => `  - ${one.field}: ${one.message}`)];
  return [`row-file: REFUSING to promote -- #${issueNumber}'s \`spec\` block fails the spec lint (${SPEC_LINT_FLAG}), ${result.findings.length} finding(s):`, ...lines, ...unchecked,
    `  Asked of #${issueNumber}'s EXISTING body at promotion time. Nothing was changed.`].join("\n");
}

/**
 * The lint of a row's BODY. `none` is a row with no `spec` block: the caller decides whether that row is a build row, because the body cannot say.
 *
 * @param body the row's body text
 * @param deps the lint's three machine answers
 */
export function lintRowBody(body: string, deps: LintDeps): { status: "none" } | ({ status: "linted" } & LintResult) {
  const blocks = specBlocksOf(body);
  if (blocks.length === 0) return { status: "none" };
  if (blocks.length > 1) {
    return { status: "linted", findings: [finding("spec", "multiple-blocks", `${blocks.length} \`spec\` blocks; a row carries ONE`)], unchecked: [] };
  }
  const parsed = parseSpec(blocks[0]);
  if (!parsed.ok) return { status: "linted", findings: [finding("spec", "unreadable", `line ${parsed.line}: ${parsed.reason}`)], unchecked: [] };
  return { status: "linted", ...lintSpec(parsed.value, deps) };
}

/**
 * The bodies of every fenced `spec` block in a row's body, in order. A row that carries more than one is refused by {@link lintRowBody}.
 *
 * @param body the row's body text
 */
export function specBlocksOf(body: string): string[] {
  return [...body.matchAll(SPEC_FENCE)].map((match) => match[1]);
}


/**
 * Lint ONE parsed spec. Pure over `deps`: the same spec and the same answers are the same findings. Sections being present is not enough: it refuses a spec whose content is vague, and names the field, because a refusal that names no field cannot be acted on.
 *
 * @param spec the parsed block
 * @param deps the lint's three machine answers
 */
export function lintSpec(spec: SpecValue, deps: LintDeps): LintResult {
  const report: Report = { findings: [], unchecked: [], deps };
  if (!isMap(spec)) {
    report.findings.push(finding("spec", "unreadable", "the block is not a mapping of fields (`files:`, `tests:`, `run:`, `out_of_scope:`)"));
    return { findings: report.findings, unchecked: report.unchecked };
  }
  checkEveryField(spec, report);
  return { findings: report.findings, unchecked: report.unchecked };
}

function checkEveryField(spec: SpecMap, report: Report): void {
  const listed = listedFiles(spec, report);
  checkFilesExist(listed, report);
  checkSize(listed, report);
  checkTests(spec, report);
  checkRun(spec, report);
  checkScope(spec, report);
  checkVague(spec, report);
}

function checkScope(spec: SpecMap, report: Report): void {
  if (isBlank(spec.out_of_scope)) {
    report.findings.push(finding("out_of_scope", "empty-out-of-scope", "`out_of_scope:` is empty; say what this row does NOT do, because a small model does everything it is not told to leave"));
  }
}

function checkVague(spec: SpecMap, report: Report): void {
  for (const [path, text] of stringsOf(spec, "")) {
    if (VERBATIM_FIELDS.has(path.split(/[.[]/)[0])) continue;
    VAGUE_PHRASES.forEach(({ name, pattern }) => {
      if (pattern.test(text)) report.findings.push(finding(path, "vague", `says "${name}" and names nothing; list the items, or say what is out of scope`));
    });
  }
}

/**
 * Every string in the value with the dotted/indexed path that names it.
 *
 * @param value the value to walk
 * @param path the path to this value, `""` at the top
 */
function stringsOf(value: SpecValue, path: string): [string, string][] {
  if (typeof value === "string") return [[path, value]];
  if (Array.isArray(value)) return value.flatMap((item, index) => stringsOf(item, `${path}[${index}]`));
  if (isMap(value)) return Object.entries(value).flatMap(([key, item]) => stringsOf(item, path === "" ? key : `${path}.${key}`));
  return [];
}

function checkRun(spec: SpecMap, report: Report): void {
  const run = spec.run;
  if (typeof run !== "string" || run.trim() === "") {
    report.findings.push(finding("run", "missing", "`run:` is required: the ONE command that runs the tests"));
    return;
  }
  checkRunIsOneCommand(run, report);
  checkExecutables(run, report);
  checkRunNamesTests(spec, run, report);
}

function checkRunIsOneCommand(run: string, report: Report): void {
  if (run.trim().includes("\n")) report.findings.push(finding("run", "run-not-executable", "`run:` is ONE command; this one spans lines"));
  const parses = report.deps.shellParses(run);
  if (parses === false) report.findings.push(finding("run", "run-not-executable", "`run:` does not parse as a shell command"));
  else if (parses === null) report.unchecked.push(finding("run", "run-not-executable", "`run:` could not be parse-checked: no shell answered"));
}

function checkExecutables(run: string, report: Report): void {
  for (const name of new Set(executablesOf(run))) {
    const found = report.deps.onPath(name);
    if (found === false) report.findings.push(finding("run", "run-not-executable", `\`${name}\` is not an executable on this machine's PATH`));
    else if (found === null) report.unchecked.push(finding("run", "run-not-executable", `\`${name}\` could not be looked up`));
  }
}

function checkRunNamesTests(spec: SpecMap, run: string, report: Report): void {
  const tests = isMap(spec.tests) ? spec.tests.path : null;
  const named = typeof tests === "string" ? tests.replace(REPO_PREFIX, "") : "";
  if (named !== "" && !run.includes(named)) {
    report.findings.push(finding("run", "run-misses-tests", `\`run:\` never names \`${named}\`, so passing it proves nothing about those tests`));
  }
}

/**
 * The executables a command line starts: every segment's first word after `VAR=value` prefixes, and the inside of `bash -c '...'`. Builtins are not executables.
 *
 * @param command the command line
 * @param depth how many `bash -c` wrappers deep this call is, starting at 0
 */
export function executablesOf(command: string, depth = 0): string[] {
  return segmentsOf(command).flatMap((segment) => {
    const words = segment.split(/\s+/).filter((word) => !/^\w+=/.test(word));
    const name = (words[0] ?? "").replace(/^\(+/, "");
    const inner = SHELL_C.exec(words.join(" "));
    const nested = inner !== null && depth < MAX_SHELL_NESTING ? executablesOf(inner[2], depth + 1) : [];
    return [...(name === "" || SHELL_BUILTINS.has(name) ? [] : [name]), ...nested];
  });
}

/**
 * The command split at the `&&`, `||`, `;`, `|` and newlines that are not inside a quote.
 *
 * @param command the command line
 */
function segmentsOf(command: string): string[] {
  const pieces = [""];
  let quote = "";
  for (let index = 0; index < command.length; index += 1) {
    quote = quoteAfter(quote, command[index]);
    if (quote === "" && operatorWidthAt(command, index) > 0) {
      pieces.push("");
      index += operatorWidthAt(command, index) - 1;
    } else pieces[pieces.length - 1] += command[index];
  }
  return nonBlankTrimmed(pieces);
}

function nonBlankTrimmed(pieces: string[]): string[] {
  return pieces.map((segment) => segment.trim()).filter((segment) => segment !== "");
}

function operatorWidthAt(command: string, index: number): number {
  return /^(?:&&|\|\||;|\||\n)/.exec(command.slice(index))?.[0].length ?? 0;
}

function checkTests(spec: SpecMap, report: Report): void {
  const tests = spec.tests;
  if (!isMap(tests)) {
    report.findings.push(finding("tests", "missing", "`tests:` is required: the test file `path:` and the `cases:`"));
    return;
  }
  if (isBlank(tests.path)) report.findings.push(finding("tests.path", "missing", "`tests.path:` is required: the file the worker must make pass"));
  checkCases(tests, report);
}

function checkCases(tests: SpecMap, report: Report): void {
  if (isBlank(tests.cases) || !Array.isArray(tests.cases)) {
    report.findings.push(finding("tests.cases", "missing", "`tests.cases:` is required: at least one case with `given`, `when` and a concrete `then`"));
    return;
  }
  tests.cases.forEach((entry, index) => checkCase(entry, index, report));
}

function checkCase(entry: SpecValue, index: number, report: Report): void {
  const base = `tests.cases[${index}]`;
  if (!isMap(entry)) {
    report.findings.push(finding(base, "missing", "a case is a mapping with `given:`, `when:` and `then:`"));
    return;
  }
  for (const part of ["given", "when", "then"] as const) {
    if (isBlank(entry[part])) report.findings.push(finding(`${base}.${part}`, "missing", `\`${part}:\` is required and is empty or absent`));
  }
  checkThen(entry.then, base, report);
}

function checkThen(then: SpecValue, base: string, report: Report): void {
  if (typeof then === "string" && then.trim() !== "" && !CONCRETE_VALUE.test(then)) {
    report.findings.push(finding(`${base}.then`, "no-assertion",
      "names no value, string, count or exit code a test could compare; write the exact assertion (`returns null`, `exit code 1`, a quoted message)"));
  }
}

function checkSize(listed: Listed[], report: Report): void {
  const paths = [...new Set(listed.map((one) => one.path))];
  if (paths.length > MAX_FILES) report.findings.push(finding("files", "too-many-files", `${paths.length} files listed; more than ${MAX_FILES} is a row to split`));
  const subsystems = [...new Set(paths.map(subsystemOf))];
  if (subsystems.length > MAX_SUBSYSTEMS) {
    report.findings.push(finding("files", "too-many-subsystems", `${subsystems.length} subsystems (${subsystems.join(", ")}); more than ${MAX_SUBSYSTEMS} is a row to split`));
  }
}

/**
 * The subsystem a path belongs to: its repository (a Region-style `repo:` prefix, else the row's own) and its top directory, two levels under `packages/`.
 * A test file and the source it tests are therefore one subsystem, and `.agent-org/roles/x.md` beside `atomaut:src/x.ts` are two: the split a row like that wants.
 *
 * @param path the path a row lists
 */
export function subsystemOf(path: string): string {
  const repo = REPO_PREFIX.exec(path)?.[1] ?? "";
  const segments = path.replace(REPO_PREFIX, "").split("/");
  const top = segments.length === 1 ? "." : segments[0] === "packages" && segments.length > 2 ? `packages/${segments[1]}` : segments[0];
  return repo === "" ? top : `${repo}:${top}`;
}

function checkFilesExist(listed: Listed[], report: Report): void {
  for (const { field, path, isNew } of listed) {
    if (!isNew) checkFileExists(field, path, report);
  }
}

function checkFileExists(field: string, path: string, report: Report): void {
  const exists = report.deps.fileExists(path);
  if (exists === false) report.findings.push(finding(field, "file-absent", `\`${path}\` does not exist and is not marked \`new: true\``));
  else if (exists === null) report.unchecked.push(finding(field, "file-absent", `\`${path}\` could not be checked: no checkout of its repository was readable`));
}

/**
 * Every file the spec lists: `files:` and the tests path, each marked `new: true` or not. A malformed entry is a finding and not a silent drop.
 *
 * @param spec the parsed block
 * @param report the findings so far, which this adds to
 */
function listedFiles(spec: SpecMap, report: Report): Listed[] {
  const listed = listedFileEntries(spec.files, report);
  const tests = spec.tests;
  if (isMap(tests)) {
    const path = listedFile({ path: tests.path ?? null, new: tests.new ?? null }, "tests.path");
    if (path !== null) listed.push(path);
  }
  return listed;
}

function listedFileEntries(files: SpecValue, report: Report): Listed[] {
  if (isBlank(files)) {
    report.findings.push(finding("files", "missing", "`files:` is required: list the exact paths the worker may change"));
    return [];
  }
  if (Array.isArray(files)) return listedEntries(files, report);
  report.findings.push(finding("files", "missing", "`files:` must be a list of paths"));
  return [];
}

function listedEntries(files: SpecValue[], report: Report): Listed[] {
  const listed: Listed[] = [];
  files.forEach((entry, index) => listed.push(...listedEntry(entry, index, report)));
  return listed;
}

function listedEntry(entry: SpecValue, index: number, report: Report): Listed[] {
  const field = `files[${index}]`;
  const one = listedFile(entry, field);
  if (one !== null) return [one];
  report.findings.push(finding(field, "missing", "a file is a path, or a mapping with `path:` and optionally `new: true`"));
  return [];
}

function listedFile(entry: SpecValue, field: string): Listed | null {
  if (typeof entry === "string" && entry.trim() !== "") return { field, path: entry.trim(), isNew: false };
  if (isMap(entry) && typeof entry.path === "string" && entry.path.trim() !== "") return { field, path: entry.path.trim(), isNew: entry.new === true };
  return null;
}

/**
 * The lint's three questions answered from this machine. `roots` maps a Region `repo:` prefix to a checkout, with `""` the row's own repository; a prefix with
 * no root is `null` (could not tell), never `false`.
 *
 * @param roots the checkout of each repository, by its prefix
 */
export function machineDeps(roots: Readonly<Record<string, string>>): LintDeps {
  return {
    fileExists: (path) => {
      const prefix = REPO_PREFIX.exec(path)?.[1] ?? "";
      const root = roots[prefix];
      return root === undefined ? null : existsSync(join(root, path.replace(REPO_PREFIX, "")));
    },
    onPath: (name) => executableOnPath(name),
    shellParses: bashParses,
  };
}

/**
 * `bash -n`: PARSES, does not run. `null` when bash itself could not be started.
 *
 * @param command the command line to parse
 */
export function bashParses(command: string): boolean | null {
  const result = spawnSync("bash", ["-n", "-c", command], { encoding: "utf8", timeout: 5000 });
  return result.error === undefined && result.status !== null ? result.status === 0 : null;
}

/**
 * Is `name` an executable file on `PATH`, or (when it has a `/`) at that path. A candidate that is missing or not executable is `false`, and that is the only answer this question has.
 *
 * @param name the executable's name, or a path
 * @param env the environment to read `PATH` and `HOME` from
 */
export function executableOnPath(name: string, env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  const candidates = name.includes("/") ? [name.replace(/^~(?=\/)/, env.HOME ?? "~")] : (env.PATH ?? "").split(delimiter).filter((dir) => dir !== "").map((dir) => join(dir, name));
  return candidates.some((candidate) => {
    try {
      accessSync(candidate, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

export const SPEC_REVIEW_LABEL = "spec:review";
/** Woken when a spec scores below {@link SPEC_REVIEW_THRESHOLD}: the first reader for rows and process. */
export const SPEC_REVIEW_WAKE = "product-manager";
/** A score below this warns. On the provider's 1..5 scale, 3 is "an engineer would have to ask"; 1 and 2 are the readings that are a warning. */
export const SPEC_REVIEW_THRESHOLD = 3;
export const SPEC_REVIEW_QUESTION = "Could an engineer who has never seen this repo build this from the spec alone, with no questions?";

type ScoreQuestion = Extract<Question, { type: "score" }>;

export type ReviewVerdict = { warn: false; reason: string } | { warn: true; reason: string; label: typeof SPEC_REVIEW_LABEL; wake: typeof SPEC_REVIEW_WAKE; score: number };

/**
 * Ask Jev through `ask` (the caller binds it to `decide`, so this file stays a leaf) and return the verdict. NEVER THROWS and NEVER BLOCKS: an `ask` that
 * throws is no reading, said in the reason, because this is a warning and the promotion has already been decided by the lint above.
 *
 * @param specText the spec block's text
 * @param ask asks the provider the score question about the spec
 */
export async function reviewSpec(specText: string, ask: (question: ScoreQuestion, specText: string) => Promise<{ value: string | number; fellBack: boolean } | null>): Promise<ReviewVerdict> {
  try {
    return specReviewVerdict(await ask(specReviewQuestion(), specText));
  } catch (error) {
    return { warn: false, reason: `Jev could not be asked (${String((error as Error)?.message ?? error).split("\n")[0]}), so there is no reading and no warning` };
  }
}

/**
 * What a score does. `fellBack` is the provider's own flag that the value is the deterministic fallback and not its reading: a fallback is NO reading, so it never
 * warns whatever number it carries. A score that is not a number in 1..5 is no reading either.
 *
 * @param answer the provider's answer, or null when it was not asked
 */
export function specReviewVerdict(answer: { value: string | number; fellBack: boolean } | null): ReviewVerdict {
  if (answer === null) return { warn: false, reason: "Jev was not asked, so there is no reading and no warning" };
  if (answer.fellBack) return { warn: false, reason: "Jev did not answer, so the fallback stood and there is no warning" };
  const score = typeof answer.value === "number" ? answer.value : Number.NaN;
  if (!(score >= 1 && score <= 5)) return { warn: false, reason: `Jev's answer \`${String(answer.value)}\` is not a score from 1 to 5, so there is no reading` };
  if (score >= SPEC_REVIEW_THRESHOLD) return { warn: false, reason: `Jev scored the spec ${score} of 5, at or above ${SPEC_REVIEW_THRESHOLD}` };
  return { warn: true, reason: `Jev scored the spec ${score} of 5, below ${SPEC_REVIEW_THRESHOLD}: ${SPEC_REVIEW_QUESTION}`, label: SPEC_REVIEW_LABEL, wake: SPEC_REVIEW_WAKE, score };
}

const SPEC_REVIEW_LEVELS: ScoreLevels = [
  "No: the spec names no files, no assertion, or no command, so the builder would have to ask what is wanted.",
  "Mostly no: one required thing is missing or vague, and a builder would have to guess it.",
  "Partly: a builder could start, but at least one decision (a name, a value, a boundary) is left to them.",
  "Mostly yes: a builder could finish; one detail would be worth confirming.",
  "Yes: every file, assertion, command and exclusion is named; a builder needs to ask nothing.",
];

/**
 * The question as the provider is asked it. THE FALLBACK IS THE TOP LEVEL, on purpose: with no provider, a spec is not warned about, because a warning that
 * fires whenever Jev is down would put `spec:review` on every row and train product-manager to ignore it.
 */
export function specReviewQuestion(): ScoreQuestion {
  return {
    type: "score",
    instructions: `${SPEC_REVIEW_QUESTION} Score the spec block you are given by position: 1 is "no, it leaves a decision to the builder in several places"; 5 is "yes, every file, assertion and exclusion is named".`,
    levels: SPEC_REVIEW_LEVELS,
    fallback: 5,
  };
}
