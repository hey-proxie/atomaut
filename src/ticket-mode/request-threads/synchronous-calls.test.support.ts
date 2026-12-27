/**
 * Test support: how many synchronous disk, program and SQLite calls a module's own text makes. A reference counts where a call would, so a function handed on as a default is one. Comments and types are no part of the syntax read.
 */
import ts from "typescript";
import type { CallCounts, CountJudgement, ModuleBindings, NodeVisit, ReadModule } from "./synchronous-calls.types.ts";

const MODULES: ReadonlySet<string> = new Set(["node:fs", "fs", "node:child_process", "child_process", "node:sqlite"]);
/** The methods that run SQL on the thread: a statement's preparation, by its own name or the trace index's cached one. */
const PREPARES: ReadonlySet<string> = new Set(["prepare", "statement"]);
/** A database by the name it is held under: its `exec` runs SQL, where a regular expression's matches text. */
const DATABASE = /(?:^|\.)#?(?:db|database)$/;

/**
 * The calls of each module of `files` that makes any.
 * @param files the modules, as paths from the root
 * @param read a module's text
 */
export function callCounts(files: Iterable<string>, read: ReadModule): Record<string, number> {
  const counted = [...files].map((file) => [file, synchronousCalls(file, read(file) ?? "")] as const);
  return Object.fromEntries(counted.filter(([, count]) => count > 0));
}

/**
 * How many synchronous calls the module at `path` makes, of those `node:fs`, `node:child_process` and `node:sqlite` offer. A call through another module's function is that module's.
 * @param path the module's path, which says whether it is TSX
 * @param text its source
 */
export function synchronousCalls(path: string, text: string): number {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const bindings: ModuleBindings = { functions: new Set(), objects: new Set() };
  eachNode(source, (node) => bind(node, bindings));
  let count = 0;
  eachNode(source, (node) => { count += callsAt(node, bindings); });
  return count;
}

/** Hand `visit` every node of the syntax under `node` that runs: no type, and nothing inside an import declaration. */
function eachNode(node: ts.Node, visit: NodeVisit): void {
  if (ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return;
  visit(node);
  if (!ts.isImportDeclaration(node)) ts.forEachChild(node, (child) => eachNode(child, visit));
}

/** Note in `bindings` the names `node` binds to a module that has synchronous calls, or to one of those calls. */
function bind(node: ts.Node, bindings: ModuleBindings): void {
  if (ts.isImportDeclaration(node) && isWatched(node.moduleSpecifier)) bindImport(node.importClause, bindings);
  if (ts.isVariableDeclaration(node) && isModuleLoad(node.initializer)) bindName(node.name, bindings);
}

function bindImport(clause: ts.ImportClause | undefined, { functions, objects }: ModuleBindings): void {
  if (clause === undefined || clause.phaseModifier === ts.SyntaxKind.TypeKeyword) return;
  if (clause.name !== undefined) objects.add(clause.name.text);
  const named = clause.namedBindings;
  if (named === undefined) return;
  if (ts.isNamespaceImport(named)) objects.add(named.name.text);
  else for (const local of importedLocals(named)) functions.add(local);
}

/** The local names `named` gives the synchronous functions it imports, type-only ones left out. */
function importedLocals(named: ts.NamedImports): string[] {
  return named.elements.filter((each) => !each.isTypeOnly && isSynchronousName((each.propertyName ?? each.name).text)).map((each) => each.name.text);
}

/** Note in `bindings` what `name` takes of a loaded module: the whole of it, as `const x = require(...)`, or some of its names, as `const { readFileSync } = await import(...)`. */
function bindName(name: ts.BindingName, bindings: ModuleBindings): void {
  if (ts.isIdentifier(name)) bindings.objects.add(name.text);
  else if (ts.isObjectBindingPattern(name)) for (const local of synchronousLocals(name)) bindings.functions.add(local);
}

/** The local names `pattern` gives the synchronous functions it takes. */
function synchronousLocals(pattern: ts.ObjectBindingPattern): string[] {
  const taken = pattern.elements.filter((each) => isSynchronousName((each.propertyName ?? each.name).getText()));
  return taken.flatMap((each) => (ts.isIdentifier(each.name) ? [each.name.text] : []));
}

/** How many synchronous calls `node` itself makes or hands on, its names read through `bindings`. */
function callsAt(node: ts.Node, bindings: ModuleBindings): number {
  if (ts.isIdentifier(node)) return Number(bindings.functions.has(node.text) && !isOnlyAName(node));
  if (ts.isPropertyAccessExpression(node)) return Number(isSynchronousName(node.name.text) && isModule(node.expression, bindings));
  if (ts.isExportDeclaration(node)) return reExported(node);
  return ts.isCallExpression(node) ? Number(isSqlCall(node)) : 0;
}

/** Whether `node` names a property or a binding, rather than use what the name holds. */
function isOnlyAName(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isBindingElement(parent)) return parent.initializer !== node;
  const isNamed = ts.isPropertyAccessExpression(parent) || ts.isPropertyAssignment(parent) || ts.isMethodDeclaration(parent) || ts.isPropertyDeclaration(parent);
  return isNamed && parent.name === node;
}

/** The synchronous calls `declaration`, an export, passes on from another module. */
function reExported(declaration: ts.ExportDeclaration): number {
  const passed = passedOn(declaration);
  return passed.filter((each) => !each.isTypeOnly && isSynchronousName((each.propertyName ?? each.name).text)).length;
}

/**
 * What an export passes on by name from a watched module: nothing for a type-only one, or one that is not from such a module.
 * @param declaration the export
 * @param declaration.moduleSpecifier where it passes on from, if anywhere
 * @param declaration.exportClause the names it passes on
 * @param declaration.isTypeOnly whether it passes on types alone
 */
function passedOn({ moduleSpecifier, exportClause, isTypeOnly }: ts.ExportDeclaration): readonly ts.ExportSpecifier[] {
  if (isTypeOnly || moduleSpecifier === undefined || exportClause === undefined) return [];
  return isWatched(moduleSpecifier) && ts.isNamedExports(exportClause) ? exportClause.elements : [];
}

function isSqlCall({ expression, arguments: given }: ts.CallExpression): boolean {
  if (!ts.isPropertyAccessExpression(expression)) return false;
  const method = expression.name.text;
  if (PREPARES.has(method)) return true;
  return method === "exec" && (given.length > 1 || DATABASE.test(expression.expression.getText()));
}

const isModule = (node: ts.Expression, { objects }: ModuleBindings): boolean => (ts.isIdentifier(node) && objects.has(node.text)) || isModuleLoad(ts.isParenthesizedExpression(node) ? node.expression : node);

/** Whether `node` loads a watched module as it runs: `require(...)`, `import(...)` or `await import(...)`. */
function isModuleLoad(node: ts.Expression | undefined): boolean {
  const load = node !== undefined && ts.isAwaitExpression(node) ? node.expression : node;
  if (load === undefined || !ts.isCallExpression(load) || load.arguments.length === 0) return false;
  const isLoader = load.expression.kind === ts.SyntaxKind.ImportKeyword || load.expression.getText() === "require";
  return isLoader && isWatched(load.arguments[0]);
}

const isWatched = (specifier: ts.Expression): boolean => ts.isStringLiteralLike(specifier) && MODULES.has(specifier.text);
const isSynchronousName = (name: string): boolean => name.endsWith("Sync");

/**
 * How the counts found stand against the counts listed: each module over its count or not listed at all, and each listed count that is higher than the module needs.
 * @param found the calls of each reached module that makes any
 * @param listed the baseline's counts
 */
export function judgeCounts(found: CallCounts, listed: CallCounts): CountJudgement {
  const listedFor = (file: string): number => (Object.hasOwn(listed, file) ? listed[file]! : 0);
  const over = Object.entries(found).filter(([file, count]) => count > listedFor(file)).map(([file, count]) => `${file}: ${count} synchronous calls, ${listedFor(file)} listed`);
  const unneeded = Object.entries(listed).filter(([file, count]) => !(count <= (found[file] ?? 0))).map(([file, count]) => `${file}: ${count} listed, ${found[file] ?? 0} made`);
  return { over, unneeded };
}
