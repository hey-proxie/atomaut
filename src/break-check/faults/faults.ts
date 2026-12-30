/**
 * The small faults of a changed file: each is one edit to one syntax node on a changed line. PURE.
 *
 * WHY NOT STRYKER (HEY-439): Stryker 10.2.0 can be held to changed lines (`--mutate file:from-to`), but npm holds no rstest runner for it. Its command runner reports only an exit code, so it cannot tell a fault that was
 * caught from one whose tests never ran, which must never be reported as caught. No built-in mutator of it drops an optional argument at a call or moves a number by one. `typescript` is already a dependency.
 */
import ts from "typescript";

import type { Fault } from "../index.types.ts";
import type { Breaking, Edit, Hunk } from "../index/fault-making.types.ts";
import { argumentEdits, bindingDefaultEdits, comparisonEdits, conditionEdits, guardEdits, literalEdits, memberEdits, operandEdits, parameterDefaultEdits } from "./operators.ts";

const TEST_CALLS = /^(test|it|before|after|beforeEach|afterEach|beforeAll|afterAll)(\.\w+)*(\(.*\))?$/s;
const ASSERT_CALLS = /^(assert|expect)\b/;

/** In a source file every operator, and nothing in a type, an import or an export list, which run nothing. */
const SOURCE: Breaking = {
  operators: [conditionEdits, comparisonEdits, guardEdits, operandEdits, argumentEdits, bindingDefaultEdits, parameterDefaultEdits, literalEdits, memberEdits],
  isLeft: (node) => ts.isTypeNode(node) || isDeclarationOnly(node),
};

/** In a test file only conditions, outside a test's body and outside an assertion. */
const TEST: Breaking = {
  operators: [conditionEdits, comparisonEdits],
  isLeft: (node) => SOURCE.isLeft(node) || isTestBodyOrAssertion(node),
};

const isDeclarationOnly = (node: ts.Node): boolean =>
  [ts.SyntaxKind.ImportDeclaration, ts.SyntaxKind.ExportDeclaration, ts.SyntaxKind.InterfaceDeclaration, ts.SyntaxKind.TypeAliasDeclaration].includes(node.kind);

function isTestBodyOrAssertion(node: ts.Node): boolean {
  if (ts.isCallExpression(node)) return ASSERT_CALLS.test(node.expression.getText());
  if (!ts.isArrowFunction(node) && !ts.isFunctionExpression(node)) return false;
  return ts.isCallExpression(node.parent) && TEST_CALLS.test(node.parent.expression.getText());
}

/**
 * The faults of the changed lines of `path`, whose text is `source`. In a `*.test.ts` file only conditions outside a test's body are broken.
 * @param path the file's path in the checkout
 * @param source its text now
 * @param hunks the lines that changed
 */
export function faultsOf(path: string, source: string, hunks: readonly Hunk[]): Fault[] {
  const tree = parsed(path, source);
  const edits = editsOf(tree, /\.test\.tsx?$/.test(path) ? TEST : SOURCE).filter((edit) => isNew(tree, edit, hunks));
  const faults = edits.map((edit) => faultOf(tree, edit));
  const once = new Map(faults.map((fault) => [`${fault.start}:${fault.end}:${fault.text}`, fault]));
  return once.values().filter((fault) => parses(path, withFault(source, fault))).toArray().toSorted((a, b) => a.line - b.line || a.start - b.start);
}

const parsed = (path: string, source: string): ts.SourceFile => ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);

/** The edits `breaking` makes of the nodes under `node`. */
function editsOf(node: ts.Node, breaking: Breaking): Edit[] {
  if (breaking.isLeft(node)) return [];
  const own = breaking.operators.flatMap((operator) => operator(node));
  const under: Edit[] = [];
  ts.forEachChild(node, (child) => void under.push(...editsOf(child, breaking)));
  return [...own, ...under];
}

const lineAt = (tree: ts.SourceFile, position: number): number => tree.getLineAndCharacterOfPosition(position).line + 1;

/** Whether the node of `edit` in `tree` is new: on a line of `hunks`, with a text that was not on the old side of that hunk. */
function isNew(tree: ts.SourceFile, edit: Edit, hunks: readonly Hunk[]): boolean {
  const first = lineAt(tree, edit.anchor.getStart());
  const last = lineAt(tree, edit.anchor.end);
  const text = (edit.context ?? edit.anchor).getText();
  return hunks.some((hunk) => hunk.from <= last && hunk.to >= first && !standsIn(hunk.removed, text));
}

/** Whether `text` stands in `old` as it is, not as a part of a longer word or number. */
function standsIn(old: string, text: string): boolean {
  const before = /^\w/.test(text) ? String.raw`(?<![\w.])` : "";
  const after = /\w$/.test(text) ? String.raw`(?![\w.])` : "";
  return new RegExp(`${before}${RegExp.escape(text)}${after}`).test(old);
}

const faultOf = (tree: ts.SourceFile, { anchor, from, to, text, words, isData }: Edit): Fault =>
  ({ file: tree.fileName, line: lineAt(tree, anchor.getStart()), words, start: from, end: to, text, ...(isData && { isData }) });

/** Whether `text` of `path` still parses: an edit that does not is no fault to try. */
export function parses(path: string, text: string): boolean {
  const { diagnostics = [] } = ts.transpileModule(text, { fileName: path, reportDiagnostics: true, compilerOptions: { target: ts.ScriptTarget.Latest, module: ts.ModuleKind.ESNext } });
  return diagnostics.length === 0;
}

/** `source` with `start` to `end` of it replaced by `text`, as a fault says. */
export const withFault = (source: string, { start, end, text }: Fault): string => `${source.slice(0, start)}${text}${source.slice(end)}`;

/** What `source`, the text of `path`, runs: its JavaScript, without types and comments. */
export const emittedOf = (path: string, source: string): string =>
  ts.transpileModule(source, { fileName: path, compilerOptions: { target: ts.ScriptTarget.Latest, module: ts.ModuleKind.ESNext, removeComments: true, verbatimModuleSyntax: true } }).outputText;
