/**
 * What a statement refers to: the names, the `import()` specifiers and the relative path literals in it (HEY-298).
 *
 * @module
 */
import ts from "typescript";

const RELATIVE_PATH = /^\.{1,2}\/[^'"`\s${}]+$/;

export interface References { refs: Set<string>; dynamic: string[]; paths: string[] }

/** Add what `node` and everything under it refers to, to `into`. */
export function collect(node: ts.Node, into: References): void {
  if (isErased(node)) return;
  if (ts.isIdentifier(node) && !isMemberName(node)) into.refs.add(node.text);
  const specifier = dynamicSpecifier(node);
  if (specifier !== undefined) {
    into.dynamic.push(specifier);
    return;
  }
  if (ts.isStringLiteralLike(node) && RELATIVE_PATH.test(node.text)) into.paths.push(node.text);
  ts.forEachChild(node, (child) => collect(child, into));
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

const NAMES_A_MEMBER: ReadonlyArray<(parent: ts.Node) => boolean> = [
  ts.isPropertyAccessExpression, ts.isPropertyAssignment, ts.isMethodDeclaration, ts.isPropertyDeclaration, ts.isGetAccessorDeclaration, ts.isSetAccessorDeclaration, ts.isJsxAttribute,
];

/** The `name` in `of.name`, `{ name: x }`, `{ name: x } = of` and a member's own name refer to no binding (`node` is the identifier). */
function isMemberName(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isBindingElement(parent)) return parent.propertyName === node;
  return NAMES_A_MEMBER.some((names) => names(parent)) && (parent as ts.NamedDeclaration).name === node;
}
