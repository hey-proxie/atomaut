/**
 * What a statement refers to: the names, the `import()` specifiers and the relative path literals in it (HEY-298).
 *
 * @module
 */
import { posix } from "node:path";

import ts from "typescript";

import type { FileUrl, ParentCheck, References } from "./unit-references.types.ts";

const RELATIVE_PATH = /^\.{1,2}\/[^'"`\s${}]+$/;

const BUILT_MODULE = /\.(ts|tsx|mjs|js)$/;
const BUILDS_PATH: ReadonlySet<string> = new Set(["join", "resolve", "toolFile"]);

/** Add what `node` and everything under it refers to, to `into`. */
export function collectReferences(node: ts.Node, into: References): void {
  if (isErased(node)) return;
  if (ts.isIdentifier(node) && !isMemberName(node)) into.refs.add(node.text);
  const specifier = dynamicSpecifier(node);
  if (specifier !== undefined) {
    into.dynamic.push(specifier);
    return;
  }
  notePaths(node, into);
  ts.forEachChild(node, (child) => collectReferences(child, into));
}

/** Add the path `node` spells, as one literal or assembled from parts, to `into`. */
function notePaths(node: ts.Node, into: References): void {
  if (ts.isStringLiteralLike(node)) noteLiteral(node.text, into);
  if (isFileUrl(node) && !RELATIVE_PATH.test(node.arguments[0].text)) into.paths.push(`./${node.arguments[0].text}`);
  const built = ts.isCallExpression(node) ? builtPath(node) : undefined;
  if (built !== undefined) into.built.push(built);
}

/** Add the string literal `text` to `into`. */
function noteLiteral(text: string, into: References): void {
  into.words.push(text);
  if (RELATIVE_PATH.test(text)) into.paths.push(text);
}

/** Whether `node` is the URL of a file beside its own (`new URL("x.ts", import.meta.url)`), where the path needs no `./` before it. An address with a scheme is no path. */
function isFileUrl(node: ts.Node): node is FileUrl {
  if (!ts.isNewExpression(node) || node.expression.getText() !== "URL") return false;
  const [path, base] = node.arguments ?? [];
  return base?.getText() === "import.meta.url" && ts.isStringLiteralLike(path) && !path.text.includes(":");
}

/** The module path the last literal `parts` given to a `join`-like `expression` spell, whatever stands before them. */
function builtPath({ expression, arguments: parts }: ts.CallExpression): string | undefined {
  if (!ts.isIdentifier(expression) || !BUILDS_PATH.has(expression.text)) return undefined;
  const fixed = parts.findLastIndex((part) => !ts.isStringLiteralLike(part)) + 1;
  const path = posix.join(...parts.slice(fixed).map((part) => (part as ts.StringLiteralLike).text));
  return BUILT_MODULE.test(path) ? path : undefined;
}

/** The literal `import()` of `node`, when it is one. */
function dynamicSpecifier(node: ts.Node): string | undefined {
  if (!ts.isCallExpression(node) || node.expression.kind !== ts.SyntaxKind.ImportKeyword) return undefined;
  const [specifier] = node.arguments;
  return specifier !== undefined && ts.isStringLiteralLike(specifier) ? specifier.text : undefined;
}

/** A type is not code, except the class an `extends` names (`node`). */
const isErased = (node: ts.Node): boolean => (ts.isTypeNode(node) && !isExtended(node)) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node);

const isExtended = (node: ts.Node): boolean =>
  ts.isExpressionWithTypeArguments(node) && ts.isHeritageClause(node.parent) && node.parent.token === ts.SyntaxKind.ExtendsKeyword;

const NAMES_A_MEMBER: ReadonlyArray<ParentCheck> = [
  ts.isPropertyAccessExpression, ts.isPropertyAssignment, ts.isMethodDeclaration, ts.isPropertyDeclaration, ts.isGetAccessorDeclaration, ts.isSetAccessorDeclaration, ts.isJsxAttribute,
];

/** The `name` in `of.name`, `{ name: x }`, `{ name: x } = of` and a member's own name refer to no binding (`node` is the identifier). */
function isMemberName(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isBindingElement(parent)) return parent.propertyName === node;
  return NAMES_A_MEMBER.some((names) => names(parent)) && (parent as ts.NamedDeclaration).name === node;
}
