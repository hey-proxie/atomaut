/** What the seam analysis asks of a parsed source and its nodes. */
import ts from "typescript";

import type { FunctionLike, NodeVisitor, Source } from "./seam-analysis.types.ts";

export const parse = (source: Source) => ts.createSourceFile(source.path, source.text, ts.ScriptTarget.Latest, true,
  source.path.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS);

export const lineOf = (sf: ts.SourceFile, node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;

export const isFunctionLike = (n: ts.Node): n is FunctionLike =>
  ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n);

export const identifierText = (n: ts.Node | undefined) => (n !== undefined && ts.isIdentifier(n) ? n.text : null);

export const bindingNames = (pattern: ts.ObjectBindingPattern) =>
  pattern.elements.map((element) => identifierText(element.name)).filter((n): n is string => n !== null);

export function callsUnder(node: ts.Node): ts.CallExpression[] {
  const out: ts.CallExpression[] = [];
  const walk = (n: ts.Node) => { if (ts.isCallExpression(n)) out.push(n); ts.forEachChild(n, walk); };
  walk(node);
  return out;
}

/**
 * Visits every node of a function's own body, not descending into nested functions.
 * @param function_ the function whose own body is visited
 * @param visit called with each node
 */
export function eachOwnNode(function_: FunctionLike, visit: NodeVisitor): void {
  const walk = (n: ts.Node) => { visit(n); if (!isFunctionLike(n)) ts.forEachChild(n, walk); };
  if (function_.body) ts.forEachChild(function_.body, walk);
}
