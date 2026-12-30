/**
 * A module's text with what cannot be a read blanked by spaces of the same length: the bodies no reached name runs, and the content of strings.
 */
import type * as typescriptModule from "typescript";
import type { Node, SourceFile } from "typescript";

import type { NodeWithBody, UnkeptBlankRequest, UnkeptScan } from "./blanked-text.types.ts";

/**
 * A call-shaped pattern is matched on this copy, so a sentence naming `runsRoot()` inside a string is not charged as a read. Quotes and newlines are kept, so offsets and line numbers still hold, and a substitution inside a template is code and stays.
 * @param ts the TypeScript module
 * @param source the parsed file
 * @param text the file's text
 */
export function blankStringContent(ts: typeof typescriptModule, source: SourceFile, text: string): string {
  const spans: [number, number][] = [];
  const visit = (node: Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) spans.push([node.getStart(source) + 1, node.getEnd() - 1]);
    else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node)) spans.push([node.getStart(source) + 1, node.getEnd() - 2]);
    else if (ts.isTemplateTail(node)) spans.push([node.getStart(source) + 1, node.getEnd() - 1]);
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(source, visit);
  return blankSpans(text, spans);
}

function blankSpans(text: string, spans: [number, number][]): string {
  let out = "";
  let from = 0;
  for (const [start, end] of spans) {
    out += text.slice(from, start) + text.slice(start, end).replaceAll(/[^\n]/g, " ");
    from = end;
  }
  return out + text.slice(from);
}

/**
 * Blanks every body that `kept` does not reach. A declaration is blanked whole, signature included, since `export function runsRoot() {` matches a call-shaped pattern as a real call does. An expression's body alone is blanked, since what surrounds it may be top-level code that really runs. A nested function inside a blanked body needs no separate blanking. The bodies are sliced rather than spread into a character array, since this runs once per file per set of names and the spread was the largest cost left.
 * @param given the parsed file, its text with comments stripped, and the names reached
 * @param given.ts the TypeScript module
 * @param given.source the parsed file
 * @param given.codeOnly the file's text, comments already stripped
 * @param given.kept the names reached, whose declarations are kept
 */
export function blankUnkept({ ts, source, codeOnly, kept }: UnkeptBlankRequest): string {
  return blankSpans(codeOnly, unkeptBodySpans(ts, source, kept));
}

function unkeptBodySpans(ts: typeof typescriptModule, source: SourceFile, kept: Set<string>): [number, number][] {
  const state: UnkeptScan = { ts, source, kept, bodies: [] };
  ts.forEachChild(source, (node) => visitUnkept(state, node));
  return state.bodies;
}

function visitUnkept(state: UnkeptScan, node: Node): void {
  const body = (node as NodeWithBody).body;
  if (body && isDeclarationWithBody(state.ts, node)) {
    if (!isReachedDeclaration(state.ts, node, state.kept)) state.bodies.push([node.getStart(state.source), node.getEnd()]);
    return;
  }
  if (body && isFunctionOrArrow(state.ts, node)) {
    state.bodies.push([body.getStart(state.source), body.getEnd()]);
    return;
  }
  state.ts.forEachChild(node, (child) => visitUnkept(state, child));
}

function isDeclarationWithBody(ts: typeof typescriptModule, node: Node): boolean {
  return ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node)
    || ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node);
}

function isReachedDeclaration(ts: typeof typescriptModule, node: Node, kept: Set<string>): boolean {
  return ts.isFunctionDeclaration(node) && node.name !== undefined && kept.has(node.name.text);
}

function isFunctionOrArrow(ts: typeof typescriptModule, node: Node): boolean {
  return ts.isFunctionExpression(node) || ts.isArrowFunction(node);
}
