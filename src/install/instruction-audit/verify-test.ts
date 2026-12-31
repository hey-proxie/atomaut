/** A test holds a rule only when it exists, is not skipped, and the required suite's runner includes its file. The test is read, never run. */
import { readFileSync } from "node:fs";
import { join, matchesGlob } from "node:path";

import ts from "typescript";

import type { Finding, TestEnforcer } from "./audit.types.ts";
import type { Job } from "./ci-gate.types.ts";
import type { SkipState } from "./verify-test.types.ts";

const RUNNERS = new Set(["describe", "it", "suite", "test"]);
const SKIP_MODIFIERS = new Set(["skip", "todo"]);
const CONDITIONAL_MODIFIERS = new Set(["runIf", "skipIf"]);
const RSTEST_CONFIG = /\brstest\s+run\b[^\n]*?--config[\s=]+(?<config>[\w.\/\-]+)/v;

const parseSource = (root: string, file: string): ts.SourceFile => ts.createSourceFile(file, readFileSync(join(root, file), "utf8"), ts.ScriptTarget.Latest, true);

/**
 * Whether the test exists, runs, and is in the suite of `job`. Whether that job blocks is judged apart, from the command `rstest run`.
 * @param root the repository's root
 * @param job the CI job, or undefined when the workflow has none of that name
 * @param enforcer the test's file and title
 * @param enforcer.file the test file
 * @param enforcer.title the test's whole title
 */
export function testFinding(root: string, job: Job | undefined, enforcer: TestEnforcer): Finding {
  try {
    return judged(root, job, enforcer);
  } catch (error) {
    return { state: "unverified", why: `${enforcer.file} or its suite could not be read: ${String((error as Error).message).split("\n", 1)[0]}` };
  }
}

function judged(root: string, job: Job | undefined, { file, title }: TestEnforcer): Finding {
  const call = callTitled(parseSource(root, file), title);
  if (call === undefined) return { state: "unverified", why: `${file} has no test titled "${title}"` };
  const states = skipStates(call);
  if (states.includes("skipped")) return { state: "advises", why: `the test "${title}" is skipped` };
  if (states.includes("may be skipped")) return { state: "unverified", why: `the test "${title}" may be skipped` };
  const outside = job === undefined ? "the workflow has no such job" : outsideSuiteReason(root, job, file);
  return outside === null ? { state: "blocks", cites: `test "${title}" (${file})`, runs: "" } : { state: "unverified", why: outside };
}

/**
 * Why the job's test run is not known to include `file`, or null when it does.
 * @param root the repository's root
 * @param job the CI job said to run the suite
 * @param file the test file
 */
function outsideSuiteReason(root: string, job: Job, file: string): string | null {
  const config = (job.steps ?? []).map((step) => RSTEST_CONFIG.exec(step.run ?? "")?.groups?.config).find((found) => found !== undefined);
  if (config === undefined) return "the job runs no suite the audit can read (`rstest run --config <file>`)";
  return includeGlobs(parseSource(root, config)).some((glob) => matchesGlob(file, glob)) ? null : `${config} does not include ${file}`;
}

/**
 * The strings of the `include` list in a test runner's configuration, read from its text.
 * @param node where to look
 */
function includeGlobs(node: ts.Node): string[] {
  if (ts.isPropertyAssignment(node) && node.name.getText() === "include" && ts.isArrayLiteralExpression(node.initializer)) return node.initializer.elements.filter(ts.isStringLiteralLike).map((element) => element.text);
  return node.getChildren().flatMap(includeGlobs);
}

/**
 * The skip state of the test itself and of every suite around it.
 * @param call the test's call
 */
function skipStates(call: ts.Node): SkipState[] {
  const states: SkipState[] = [];
  for (let node: ts.Node | undefined = call; node !== undefined; node = node.parent) {
    if (ts.isCallExpression(node) && RUNNERS.has(namesOf(node.expression)[0])) states.push(skipStateOf(node));
  }
  return states;
}

/**
 * The names along a call's callee, such as `test` and `skip` of `test.skip("x", ...)`.
 * @param callee the called expression
 */
function namesOf(callee: ts.Expression): string[] {
  if (ts.isIdentifier(callee)) return [callee.text];
  if (ts.isPropertyAccessExpression(callee)) return [...namesOf(callee.expression), callee.name.text];
  return ts.isCallExpression(callee) ? namesOf(callee.expression) : [];
}

/**
 * What the call's own modifiers and options say about skipping it. A condition that is not a literal cannot be read.
 * @param call a call of a test or suite function
 */
function skipStateOf(call: ts.CallExpression): SkipState {
  const names = namesOf(call.expression);
  if (names.some((name) => SKIP_MODIFIERS.has(name))) return "skipped";
  if (names.some((name) => CONDITIONAL_MODIFIERS.has(name)) || hasUnreadOptions(call)) return "may be skipped";
  const skips = call.arguments.filter(ts.isObjectLiteralExpression).flatMap((options) => [...options.properties])
    .filter((property) => property.name !== undefined && SKIP_MODIFIERS.has(property.name.getText()));
  const values = skips.map((property) => (ts.isPropertyAssignment(property) ? property.initializer : null));
  if (values.every((value) => value?.kind === ts.SyntaxKind.FalseKeyword)) return "runs";
  return values.some((value) => value !== null && (value.kind === ts.SyntaxKind.TrueKeyword || ts.isStringLiteral(value))) ? "skipped" : "may be skipped";
}

/** Whether what is passed between the title and the body, or spread into it, of the arguments `passed`, is something whose `skip` the text does not show. */
function hasUnreadOptions({ arguments: passed }: ts.CallExpression): boolean {
  const between = passed.slice(1, -1);
  return between.some((argument) => !ts.isObjectLiteralExpression(argument) || argument.properties.some(ts.isSpreadAssignment));
}

/**
 * The call titled `title`, if the file has one.
 * @param node where to look
 * @param title the test's whole title
 */
function callTitled(node: ts.Node, title: string): ts.CallExpression | undefined {
  if (ts.isCallExpression(node) && isTitled(node, title)) return node;
  return ts.forEachChild(node, (child) => callTitled(child, title));
}

function isTitled(call: ts.CallExpression, title: string): boolean {
  const [first] = call.arguments;
  const isThatTitle = first !== undefined && ts.isStringLiteralLike(first) && first.text === title;
  return isThatTitle && RUNNERS.has(namesOf(call.expression)[0]);
}
