/**
 * The parts of reading a path that follow nothing: how places join, and what a file's syntax alone says of an export or a callback (HEY-298).
 *
 * @module
 */
import { posix } from "node:path";

import ts from "typescript";

import type { Place } from "./index.types.ts";
import type { ExportSource } from "./path-places-syntax.types.ts";

/** `path` under `base`, with the root as `""`. */
export const joined = (base: string, path: string): string => {
  const whole = posix.join(base, path).replace(/\/$/, "");
  return whole === "." ? "" : whole;
};
export const placeAt = (path: string): Place => ({ dir: joined("", path), open: false });
export const parentOf = (directory: string): string => joined("", posix.dirname(directory === "" ? "." : directory));
export const skipAs = (node: ts.Expression): ts.Expression => (ts.isAsExpression(node) ? skipAs(node.expression) : node);

/** Where `file` gets what it exports as `exported`. */
export function exportedFrom(file: ts.SourceFile, exported: string): ExportSource | undefined {
  const declaration = file.statements.filter(ts.isVariableStatement).flatMap((each) => [...each.declarationList.declarations])
    .find((each) => ts.isIdentifier(each.name) && each.name.text === exported);
  if (declaration !== undefined) return { declaration };
  return file.statements.map((statement) => passedOn(statement, exported)).find((passed) => passed !== undefined);
}

/** `export { x } from`, or an `import { x }` the file exports again: where `exported` comes from, when `statement` says. */
function passedOn(statement: ts.Statement, exported: string): ExportSource | undefined {
  const element = namedOf(statement)?.elements.find((each) => each.name.text === exported);
  if (element === undefined) return undefined;
  const specifier = (statement as ts.ImportDeclaration | ts.ExportDeclaration).moduleSpecifier;
  return specifier === undefined ? undefined : { specifier, name: (element.propertyName ?? element.name).text };
}

/** The names a `statement` imports or exports by name. */
function namedOf(statement: ts.Statement): ts.NamedImports | ts.NamedExports | undefined {
  const named = clauseOf(statement);
  if (named === undefined) return undefined;
  return ts.isNamedExports(named) || ts.isNamedImports(named) ? named : undefined;
}

/** The braces or `* as` of an import or export `statement`. */
function clauseOf(statement: ts.Statement): ts.NamedExportBindings | ts.NamedImportBindings | undefined {
  if (ts.isExportDeclaration(statement)) return statement.exportClause;
  return ts.isImportDeclaration(statement) ? statement.importClause?.namedBindings : undefined;
}

const ARRAY_ITERATION_METHODS: ReadonlySet<string> = new Set(["map", "flatMap", "forEach", "filter", "some", "every"]);

/** For the first parameter `declaration` of a callback in `[...].map((each) => ...)`: the array. */
export function arrayRunOver(declaration: ts.ParameterDeclaration): ts.Expression | undefined {
  const function_ = declaration.parent;
  const call = function_.parent;
  if (function_.parameters.indexOf(declaration) !== 0 || !ts.isCallExpression(call) || !ts.isPropertyAccessExpression(call.expression)) return undefined;
  return ARRAY_ITERATION_METHODS.has(call.expression.name.text) ? call.expression.expression : undefined;
}
