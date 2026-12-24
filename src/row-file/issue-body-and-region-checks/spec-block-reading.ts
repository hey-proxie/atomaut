/**
 * Reads a row body's `spec` fence: the verdict that refuses a spec the grammar cannot read or that is missing a field, and the `rows.specBlock` flag that switches that verdict on.
 */
import { readFileSync } from "node:fs";
import { projectRootOrRefuse } from "../../lib/settings-root.ts";
import { HOME_SETTINGS } from "../../project/project-config.ts";
import { parseSpecYaml, type SpecValue } from "./spec-yaml-reading.ts";
import { SpecUnreadable } from "./spec-unreadable.ts";

/** The words a `then` may be made of and still assert nothing. The deeper vagueness lint is a11ign#5117's, at Ready. */
const EMPTY_THENS: ReadonlySet<string> = new Set(["works", "correct", "as expected", "ok"]);

const asList = (value: SpecValue | undefined): SpecValue[] | null => (Array.isArray(value) ? value : null);
const asMap = (value: SpecValue | undefined): { [key: string]: SpecValue } | null =>
  value !== undefined && typeof value === "object" && !Array.isArray(value) ? value : null;
const isBlank = (value: SpecValue | undefined): boolean => value === undefined || (typeof value === "string" && value.trim() === "")
  || (Array.isArray(value) && value.length === 0) || (typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0);

/**
 * THE `spec` BLOCK VERDICT, PURE (`null` means proceed). Exported so `row-promote` and the Ready-time spec lint can call it.
 * A row with no spec fence is exempt: the row states its own exemption, and this does not guess it.
 * @param body the row's body
 */
export function specBlockRefusal(body: string): string | null {
  const { blocks, unterminated } = specFencesOf(body);
  if (unterminated) return "REFUSING to file -- a ```spec fence is never closed, so its block cannot be read. Close it with a line of three backticks.";
  if (blocks.length === 0) return null;
  if (blocks.length > 1) return `REFUSING to file -- the body has ${blocks.length} \`spec\` fences; a build row carries ONE spec block. Merge them into one.`;
  return specBlockVerdict(blocks[0]!);
}

function specBlockVerdict(source: string): string | null {
  const read = specProblemsOf(source);
  if ("unreadable" in read) return `REFUSING to file -- the \`spec\` block does not read as YAML: ${read.unreadable}.`;
  const { problems } = read;
  if (problems.length === 0) return null;
  return specProblemsRefusal(problems);
}

function specProblemsRefusal(problems: string[]): string {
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
  filesProblems(problems, root);
  testsProblems(problems, root);
  runAndScopeProblems(problems, root);
  problems.push(...optionalFieldProblems(root));
  return problems;
}

function filesProblems(problems: string[], root: { [key: string]: SpecValue }): void {
  if (needProblem(problems, "files", root.files)) stringsProblems(problems, "files", root.files!);
}

function testsProblems(problems: string[], root: { [key: string]: SpecValue }): void {
  if (needProblem(problems, "tests", root.tests)) noteTestsProblems(problems, root.tests);
}

function runAndScopeProblems(problems: string[], root: { [key: string]: SpecValue }): void {
  const runRefused = needProblem(problems, "run", root.run) && (typeof root.run !== "string" || /\n/.test(root.run.trim()));
  if (runRefused) problems.push("run: must be ONE command on one line");
  const scopeRefused = needProblem(problems, "out_of_scope", root.out_of_scope) && !(typeof root.out_of_scope === "string" || asList(root.out_of_scope));
  if (scopeRefused) problems.push("out_of_scope: must be a sentence or a list");
}

function needProblem(problems: string[], path: string, value: SpecValue | undefined): boolean {
  if (value === undefined) {
    problems.push(`${path}: missing (a required field)`);
    return false;
  }
  if (isBlank(value)) {
    problems.push(`${path}: empty`);
    return false;
  }
  return true;
}

function stringsProblems(problems: string[], path: string, value: SpecValue): void {
  const list = asList(value);
  if (!list) {
    problems.push(`${path}: must be a list`);
    return;
  }
  list.forEach((item, i) => {
    if (typeof item !== "string" || item.trim() === "") problems.push(`${path}[${i}]: empty or not a string`);
  });
}

function noteTestsProblems(problems: string[], tests: SpecValue): void {
  const map = asMap(tests);
  if (!map) {
    problems.push("tests: must be a map with `path` and `cases`");
    return;
  }
  if (needProblem(problems, "tests.path", map.path) && typeof map.path !== "string") problems.push("tests.path: must be one path");
  if (needProblem(problems, "tests.cases", map.cases)) casesProblems(problems, map.cases);
}

function casesProblems(problems: string[], value: SpecValue): void {
  const cases = asList(value);
  if (!cases) {
    problems.push("tests.cases: must be a list");
    return;
  }
  cases.forEach((one, caseIndex) => noteCaseProblems(problems, { one, caseIndex }));
}

function noteCaseProblems(problems: string[], { one, caseIndex }: { one: SpecValue; caseIndex: number; }): void {
  const fields = asMap(one);
  if (!fields) {
    problems.push(`tests.cases[${caseIndex}]: must be a map with \`given\`, \`when\` and \`then\``);
    return;
  }
  for (const name of ["given", "when", "then"] as const) caseSentenceProblems(problems, { at: `tests.cases[${caseIndex}].${name}`, name, value: fields[name] });
}

function caseSentenceProblems(problems: string[], { at, name, value }: { at: string; name: "given" | "when" | "then"; value: SpecValue | undefined; }): void {
  if (!needProblem(problems, at, value)) return;
  if (typeof value !== "string") {
    problems.push(`${at}: must be a sentence`);
    return;
  }
  const said = value.trim().toLowerCase().replace(/[\s.!]+$/, "");
  if (name === "then" && EMPTY_THENS.has(said)) problems.push(`${at}: \`${said}\` asserts nothing -- name the value, the output or the refusal that is observed`);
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
export function readSpecBlockFlag(): boolean {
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
