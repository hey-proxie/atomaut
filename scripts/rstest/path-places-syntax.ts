/**
 * The parts of reading a path that follow nothing: how places join, and what a file's syntax alone says of an export or a callback (HEY-298).
 *
 * @module
 */
import { posix } from "node:path";
import ts from "typescript";

/** `dir` is repo-relative (`""` is the root). `open` covers everything under it, at any depth; otherwise only its direct children. */
export interface Place { dir: string; open: boolean }

/** A file as the evaluator reads it: where it is, and its parsed text with names resolved within it. */
export interface Module { path: string; file: ts.SourceFile; checker: ts.TypeChecker }

/** The module a relative `specifier` of `from` names, or undefined. */
export type Importing = (from: string, specifier: string) => Module | undefined;

/** Where a file's export comes from: a `const` of its own, or another file's `name`. */
export type ExportSource = { declaration: ts.VariableDeclaration } | { specifier: ts.Expression; name: string };

/** `path` under `base`, with the root as `""`. */
export const joined = (base: string, path: string): string => {
  const whole = posix.join(base, path).replace(/\/$/, "");
  return whole === "." ? "" : whole;
};
export const placeAt = (path: string): Place => ({ dir: joined("", path), open: false });
export const parentOf = (dir: string): string => joined("", posix.dirname(dir === "" ? "." : dir));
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

const RUNS_OVER_ARRAY: ReadonlySet<string> = new Set(["map", "flatMap", "forEach", "filter", "some", "every"]);

/** For the first parameter `declaration` of a callback in `[...].map((each) => ...)`: the array. */
export function arrayRunOver(declaration: ts.ParameterDeclaration): ts.Expression | undefined {
  const fn = declaration.parent;
  const call = fn.parent;
  if (fn.parameters.indexOf(declaration) !== 0 || !ts.isCallExpression(call) || !ts.isPropertyAccessExpression(call.expression)) return undefined;
  return RUNS_OVER_ARRAY.has(call.expression.name.text) ? call.expression.expression : undefined;
}
