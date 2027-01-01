/**
 * What a proposal may change (HEY-642): one passage added inside one text of the worker's brief, and nothing else. The two versions of the file are parsed, so a change to code, a second
 * change or a removed word is refused whatever the patch looks like. PURE.
 */
import { createHash } from "node:crypto";

import ts from "typescript";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { Checked, FileVersions, Insertion, ParsedSource, TextualNode } from "./patch-check.types.ts";

/** The files a proposal may change. Adding one is a change a person reviews: everything not named here is protected. */
export const CHANGEABLE: readonly string[] = ["src/ticket-mode/worker-files/work-brief.ts"];

/** The most characters one passage may be. */
export const MAX_PASSAGE = 600;

/** The passage `after` adds to `before`, or why it may not be proposed. */
export function checkedPassage({ before, after }: FileVersions): Checked {
  const insertion = insertionOf(before, after);
  if (insertion === null) return refused("the patch does more than add one passage");
  if (insertion.added.length > MAX_PASSAGE) return refused(`the passage is ${insertion.added.length} characters, and may be ${MAX_PASSAGE}`);
  if (interpolationsIn(after) > interpolationsIn(before)) return refused("the passage adds a ${, which would put code into the brief");
  const why = treeRefusal(parsed(before), parsed(after));
  return why === null ? { passage: insertion.added, refusal: null } : refused(why);
}

/**
 * The name of an added `passage`. Where in a text it was added turns its characters round (`a. Check ` for `Check a. `), so the hash is of the turn that sorts first.
 */
export function wordsHash(passage: string): string {
  const turns = Array.from(passage, (_, at) => `${passage.slice(at)}${passage.slice(0, at)}`.trim());
  return createHash("sha256").update(turns.toSorted(compareCodeUnits)[0]).digest("hex");
}

const refused = (refusal: string): Checked => ({ passage: null, refusal });

const interpolationsIn = (text: string): number => text.split("${").length - 1;

/** What `after` holds that `before` does not, when all of `before` is there around it; null when anything was taken out or changed, or nothing added. */
function insertionOf(before: string, after: string): Insertion | null {
  const length = after.length - before.length;
  if (length <= 0) return null;
  let start = 0;
  while (start < before.length && before[start] === after[start]) start += 1;
  return after.slice(start + length) === before.slice(start) ? { added: after.slice(start, start + length) } : null;
}

const parsed = (text: string): ts.SourceFile => ts.createSourceFile("brief.ts", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

/** Why the trees `before` and `after` differ by more than one text of the brief that only grew, or null when they do not. */
function treeRefusal(before: ts.SourceFile, after: ts.SourceFile): string | null {
  if ((after as ParsedSource).parseDiagnostics.length > 0) return "the patched file does not parse";
  const old = nodesOf(before);
  const now = nodesOf(after);
  if (old.length !== now.length || old.some((node, at) => node.kind !== now[at].kind)) return "the patch changes code, not only a text";
  const changed = now.map((node, at) => ({ node, was: textOf(old[at]) })).filter(({ node, was }) => textOf(node) !== was);
  if (changed.length !== 1) return "the patch does not add to one text";
  const [{ node, was }] = changed;
  if (!isTextNode(node) || !isBriefText(node)) return "the passage is not inside a text of the brief";
  return insertionOf(was as string, textOf(node) as string) === null ? "the patch rewords a text" : null;
}

function nodesOf(source: ts.SourceFile): ts.Node[] {
  const all: ts.Node[] = [];
  const visit = (node: ts.Node): void => {
    all.push(node);
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(source, visit);
  return all;
}

const textOf = (node: ts.Node): string | undefined => (node as TextualNode).text;

const isTextNode = (node: ts.Node): boolean => ts.isStringLiteral(node) || ts.isTemplateLiteralToken(node);

/** Whether the text `node` is what a function gives or a constant holds, and not a value the code reads: a module's path, an argument, a key or a side of a comparison. */
function isBriefText(node: ts.Node): boolean {
  const { parent } = node;
  if (ts.isReturnStatement(parent)) return true;
  if (ts.isVariableDeclaration(parent)) return parent.initializer === node;
  if (ts.isArrowFunction(parent)) return parent.body === node;
  return isPartOfText(node, parent) && isBriefText(parent);
}

/** Whether `node` flows into the value of `parent`. */
function isPartOfText(node: ts.Node, parent: ts.Node): boolean {
  if (ts.isTemplateExpression(parent) || ts.isTemplateSpan(parent) || ts.isParenthesizedExpression(parent)) return true;
  if (ts.isConditionalExpression(parent)) return parent.condition !== node;
  return ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.PlusToken;
}
