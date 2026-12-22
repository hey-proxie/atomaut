/**
 * What one file declares, imports and exports, and what each top-level statement refers to: the units `declaration-graph.ts` walks (HEY-298).
 *
 * A UNIT IS ONE TOP-LEVEL DECLARATION (one declarator of a `const` statement). A statement that declares no name is the file's LOAD EFFECT: it runs for whoever loads the file.
 * A statement under an "am I the script being run" guard is not: it runs only for `node <file>`, which a test reaches by naming the path.
 *
 * NAMES ARE MATCHED WITHOUT REGARD TO SHADOWING, which can only select more. Types are never read: they are erased, and the whole-program typecheck finds what they break.
 *
 * @module
 */
import ts from "typescript";
import { isJsxFile } from "../../src/lib/blank-comments.ts";
import { collect } from "./unit-references.ts";

/** The unit of a statement that runs only when the file is the script being run. */
export const MAIN_GUARD = "<main>";
const MAIN_GUARD_CONDITION = /process\.argv\[1\]|import\.meta\.main|!\s*isMainThread\b|\bisEntry(Script|Point)\b|\bisMain(Module)?\b|\bisCliEntry\b|\brunAsScript\b/;

/** One top-level declaration or statement. `name` is null for a load effect. */
export interface Unit {
  name: string | null;
  refs: Set<string>;
  /** The specifiers of the `import()` calls in it. */
  dynamic: string[];
  /** The relative path literals in it. */
  paths: string[];
  /** The module paths it assembles from parts. */
  built: string[];
  /** Every string literal in it. */
  words: string[];
  start: number;
  end: number;
  node: ts.Node;
  /** A variable whose initializer is a call, a `new` or an `await`. */
  callsAtLoad: boolean;
}

/** A name bound by an import: `imported` is `*` for a namespace. */
export interface Binding { from: string; imported: string }
/** `export { imported as exported } from`, and `export * from` as `*` to `*`. */
export interface Reexport { from: string; imported: string; exported: string }

export interface FileUnits {
  units: Unit[];
  imports: Map<string, Binding>;
  reexports: Reexport[];
  /** Where each `from "..."` specifier stands: an import or re-export is followed as one, and is no string that names the file. */
  specifiers: Array<[number, number]>;
  /** Local name to the names it is exported under. */
  exportedAs: Map<string, string[]>;
}

/** The units of the file at `path` that holds `text`. */
export function readUnits(path: string, text: string): FileUnits {
  const file = ts.createSourceFile(isJsxFile(path) ? "/units.tsx" : "/units.ts", text, ts.ScriptTarget.Latest, true);
  const found: FileUnits = { units: [], imports: new Map(), reexports: [], specifiers: [], exportedAs: new Map() };
  for (const statement of file.statements) readStatement(statement, found);
  return found;
}

/** Add what the top-level `statement` declares to `found`. */
function readStatement(statement: ts.Statement, found: FileUnits): void {
  if (ts.isImportDeclaration(statement)) readImport(statement, found);
  else if (ts.isExportDeclaration(statement)) readExport(statement, found);
  else readDeclaration(statement, found);
}

/** Add the `statement` that neither imports nor re-exports to `found`; a type and an ambient declaration are no code. */
function readDeclaration(statement: ts.Statement, found: FileUnits): void {
  if (ts.isExportAssignment(statement)) addDefaultExpression(statement, found);
  else if (isTypeOnly(statement)) return;
  else if (ts.isVariableStatement(statement)) readVariables(statement, found);
  else if (isNamedDeclaration(statement)) readNamed(statement, found);
  else found.units.push(unitOf(isMainGuard(statement) ? MAIN_GUARD : null, statement));
}

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind): boolean => ts.canHaveModifiers(node) && (ts.getModifiers(node)?.some((modifier) => modifier.kind === kind) ?? false);
const isAmbient = (node: ts.Node): boolean => hasModifier(node, ts.SyntaxKind.DeclareKeyword);
const isTypeOnly = (node: ts.Node): boolean => ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || isAmbient(node);
const isMainGuard = (statement: ts.Statement): boolean => ts.isIfStatement(statement) && MAIN_GUARD_CONDITION.test(statement.expression.getText());

type NamedDeclaration = ts.FunctionDeclaration | ts.ClassDeclaration | ts.EnumDeclaration | ts.ModuleDeclaration;
const isNamedDeclaration = (statement: ts.Statement): statement is NamedDeclaration =>
  ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement) || ts.isModuleDeclaration(statement);

/** A side-effect import `statement` is there for all the file does, so anything reached in it is reached in `found`; a type-only one is nothing. */
function readImport(statement: ts.ImportDeclaration, found: FileUnits): void {
  noteSpecifier(statement, found);
  const clause = statement.importClause;
  const from = (statement.moduleSpecifier as ts.StringLiteral).text;
  if (clause === undefined) found.units.push({ ...unitOf(null, statement), dynamic: [from] });
  else if (!clause.isTypeOnly) readBindings(clause, from, found);
}

/** Add where the `moduleSpecifier` of an import or re-export stands to `found`. */
function noteSpecifier({ moduleSpecifier }: ts.ImportDeclaration | ts.ExportDeclaration, found: FileUnits): void {
  if (moduleSpecifier !== undefined) found.specifiers.push([moduleSpecifier.getStart(), moduleSpecifier.end]);
}

/** Add the names `clause` binds from `from` to `found`. */
function readBindings(clause: ts.ImportClause, from: string, found: FileUnits): void {
  if (clause.name !== undefined) found.imports.set(clause.name.text, { from, imported: "default" });
  const named = clause.namedBindings;
  if (named === undefined) return;
  if (ts.isNamespaceImport(named)) found.imports.set(named.name.text, { from, imported: "*" });
  else readElements(named, from, found);
}

/** Add the values among the `named` imports of `from` to `found`. */
function readElements(named: ts.NamedImports, from: string, found: FileUnits): void {
  for (const element of named.elements.filter((each) => !each.isTypeOnly)) found.imports.set(element.name.text, { from, imported: (element.propertyName ?? element.name).text });
}

/** Add what the export `statement` passes on to `found`. */
function readExport(statement: ts.ExportDeclaration, found: FileUnits): void {
  noteSpecifier(statement, found);
  if (statement.isTypeOnly) return;
  const from = statement.moduleSpecifier === undefined ? undefined : (statement.moduleSpecifier as ts.StringLiteral).text;
  const clause = statement.exportClause;
  if (clause === undefined || ts.isNamespaceExport(clause)) readStar(clause?.name.text ?? "*", from, found);
  else for (const element of clause.elements.filter((each) => !each.isTypeOnly)) readExported(element, from, found);
}

/** Add `export * from` or `export * as` to `found`, under the name `exported`, taken from `from`. */
function readStar(exported: string, from: string | undefined, found: FileUnits): void {
  if (from !== undefined) found.reexports.push({ from, imported: "*", exported });
}

/** Add one `element` of an `export { }` list, taken from `from` when it names a file, to `found`. */
function readExported(element: ts.ExportSpecifier, from: string | undefined, found: FileUnits): void {
  const local = (element.propertyName ?? element.name).text;
  if (from === undefined) exportAs(found, local, element.name.text);
  else found.reexports.push({ from, imported: local, exported: element.name.text });
}

/** Record in `found` that `local` is exported as `exported`. */
function exportAs(found: FileUnits, local: string, exported: string): void {
  found.exportedAs.set(local, [...(found.exportedAs.get(local) ?? []), exported]);
}

/** Add `export default <expression>` of `statement` to `found`. */
function addDefaultExpression(statement: ts.ExportAssignment, found: FileUnits): void {
  found.units.push(unitOf("default", statement));
  exportAs(found, "default", "default");
}

/** Add a unit for each name the `statement` binds to `found`. */
function readVariables(statement: ts.VariableStatement, found: FileUnits): void {
  const exported = hasModifier(statement, ts.SyntaxKind.ExportKeyword);
  for (const declaration of statement.declarationList.declarations) {
    for (const name of boundNames(declaration.name)) addVariable({ name, declaration, exported }, found);
  }
}

/** Add the variable `name` of `declaration`, `exported` or not, to `found`. */
function addVariable({ name, declaration, exported }: { name: string; declaration: ts.VariableDeclaration; exported: boolean }, found: FileUnits): void {
  found.units.push(unitOf(name, declaration));
  if (exported) exportAs(found, name, name);
}

const boundNames = (name: ts.BindingName): string[] =>
  ts.isIdentifier(name) ? [name.text] : name.elements.flatMap((element) => (ts.isBindingElement(element) ? boundNames(element.name) : []));

/** Add the function, class, enum or namespace `statement` to `found`; an overload signature has no body and is erased. */
function readNamed(statement: NamedDeclaration, found: FileUnits): void {
  if (ts.isFunctionDeclaration(statement) && statement.body === undefined) return;
  const name = statement.name?.text ?? "default";
  found.units.push(unitOf(name, statement));
  if (hasModifier(statement, ts.SyntaxKind.ExportKeyword)) exportAs(found, name, hasModifier(statement, ts.SyntaxKind.DefaultKeyword) ? "default" : name);
}

const isCall = (value: ts.Expression): boolean => ts.isCallExpression(value) || ts.isNewExpression(value) || ts.isAwaitExpression(value);

/** The unit `name` of the statement or declarator `node`. */
function unitOf(name: string | null, node: ts.Node): Unit {
  const value = ts.isVariableDeclaration(node) ? node.initializer : undefined;
  const callsAtLoad = value !== undefined && isCall(value);
  const unit: Unit = { name, refs: new Set(), dynamic: [], paths: [], built: [], words: [], start: node.getStart(), end: node.end, node, callsAtLoad };
  if (!ts.isImportDeclaration(node)) collect(node, unit);
  return unit;
}
