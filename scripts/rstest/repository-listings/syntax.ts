/** What a parsed node says: what a call names, what a name declares, and whether an import is of a file of this repository. */

import ts from "typescript";

import type { ImportedName } from "../repository-listings.types.ts";

export function childrenOf(node: ts.Node): ts.Node[] {
  const children: ts.Node[] = [];
  ts.forEachChild(node, (child) => { children.push(child); });
  return children;
}

/** The name `call` calls, bare or as a method. */
export function calleeName(call: ts.CallExpression): string | undefined {
  if (ts.isIdentifier(call.expression)) return call.expression.text;
  return ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : undefined;
}

/** The function `name` that `file` declares. */
export function functionNamed(file: ts.SourceFile, name: string): ts.FunctionLikeDeclaration | undefined {
  const declarations = file.statements.flatMap(declaredBy);
  return localFunctionOf(declarations.find((each) => each.name !== undefined && ts.isIdentifier(each.name) && each.name.text === name));
}

/** The functions and variables the top-level `statement` declares. */
function declaredBy(statement: ts.Statement): Array<ts.FunctionDeclaration | ts.VariableDeclaration> {
  if (ts.isFunctionDeclaration(statement)) return [statement];
  return ts.isVariableStatement(statement) ? [...statement.declarationList.declarations] : [];
}

export function localFunctionOf(declaration: ts.Declaration | undefined): ts.FunctionLikeDeclaration | undefined {
  if (declaration === undefined) return undefined;
  if (ts.isFunctionDeclaration(declaration)) return declaration;
  const value = ts.isVariableDeclaration(declaration) ? declaration.initializer : undefined;
  if (value === undefined) return undefined;
  return ts.isArrowFunction(value) || ts.isFunctionExpression(value) ? value : undefined;
}

export const isImportedName = (declaration: ts.Declaration): declaration is ImportedName => ts.isImportSpecifier(declaration) || ts.isImportClause(declaration) || ts.isNamespaceImport(declaration);

/** Whether `declaration` is a name imported from a file of this repository (`HOME_CHECKOUT`, `SHIPPED_DIR`): a value so named is a place in it, where a package's or Node's is not. */
export function isLocalImportedName(declaration: ts.Declaration | undefined): boolean {
  if (declaration !== undefined && ts.isBindingElement(declaration)) return isLocalDynamicImport(declaration.parent.parent);
  if (declaration === undefined || !isImportedName(declaration)) return false;
  const statement = ts.findAncestor(declaration, ts.isImportDeclaration);
  return statement !== undefined && isRelativeSpecifier(statement.moduleSpecifier);
}

/** Whether `bound` is `await import("./...")`: the names taken from it are another file's, as a static import's are. */
function isLocalDynamicImport(bound: ts.Node): boolean {
  if (!ts.isVariableDeclaration(bound) || bound.initializer === undefined) return false;
  const value = ts.isAwaitExpression(bound.initializer) ? bound.initializer.expression : bound.initializer;
  return ts.isCallExpression(value) && isLocalImportCall(value);
}

/** Whether `call` is `import("./...")`. */
export const isLocalImportCall = (call: ts.CallExpression): boolean => call.expression.kind === ts.SyntaxKind.ImportKeyword && call.arguments.some(isRelativeSpecifier);

const isRelativeSpecifier = (specifier: ts.Expression): boolean => ts.isStringLiteralLike(specifier) && specifier.text.startsWith(".");
