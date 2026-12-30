/**
 * Test support: how many synchronous disk, program and SQLite calls a module's own text makes. A call is known by the function's name, whatever holds it, so one made through an injected `fs` or a directory stream counts too. A reference counts where a
 * call would, so a function handed on as a default is one, and so is each use of the name it is given. The parts of a split module, `x.ts` and the modules in `x/`, share those names, as they did when they were one file. Comments and types are no part of the syntax read.
 */
import * as childProcess from "node:child_process";
import * as fs from "node:fs";

import ts from "typescript";

import { sharedAliases } from "./split-aliases.test.support.ts";
import type { CallCounts, CountJudgement, NodeVisit, ReadBase, ReadModule } from "./synchronous-calls.types.ts";

/** Every synchronous function of `node:fs` and `node:child_process`, and the class that opens a SQLite database. */
const SYNCHRONOUS: ReadonlySet<string> = new Set([...[fs, childProcess].flatMap((module) => Object.keys(module)).filter((name) => name.endsWith("Sync")), "DatabaseSync"]);
/** The methods that run SQL on the thread, given the SQL: a statement's preparation, by its own name or the trace index's cached one. */
const PREPARES: ReadonlySet<string> = new Set(["prepare", "statement"]);
/** A database by the name it is held under: its `exec` runs SQL, where a regular expression's matches text, and its `close` writes to the disk. */
const DATABASE = /(?:^|\.)#?(?:db|database)$/;

/**
 * The calls of each module of `files` that makes any.
 * @param files the modules, as paths from the root
 * @param read a module's text
 */
export function callCounts(files: Iterable<string>, read: ReadModule): Record<string, number> {
  const sources = new Map([...files].map((file) => [file, sourceOf(file, read(file) ?? "")]));
  const shared = sharedAliases(new Map([...sources].map(([file, source]) => [file, aliasesIn(source)])));
  const counted = [...sources].map(([file, source]) => [file, callsIn(source, shared(file))] as const);
  return Object.fromEntries(counted.filter(([, count]) => count > 0));
}

/**
 * How many synchronous calls the module at `path` makes. A call through another module's function is that module's.
 * @param path the module's path, which says whether it is TSX
 * @param text its source
 */
export function synchronousCalls(path: string, text: string): number {
  return callsIn(sourceOf(path, text));
}

const sourceOf = (path: string, text: string): ts.SourceFile => ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);

/** The other names `source` gives synchronous functions. */
function aliasesIn(source: ts.SourceFile): Set<string> {
  const aliases = new Set<string>();
  eachNode(source, (node) => noteAlias(node, aliases));
  return aliases;
}

/**
 * The synchronous calls of `source`. A name of `shared`, which another part of the same split module gives a synchronous function, stands for it here only where `source` is handed something under that name.
 * @param source the module's syntax
 * @param shared the names the other parts of its split module give synchronous functions
 */
function callsIn(source: ts.SourceFile, shared: ReadonlySet<string> = new Set()): number {
  const aliases = aliasesIn(source).union(shared.intersection(namesHandedTo(source)));
  let count = 0;
  eachNode(source, (node) => { count += callsAt(node, aliases); });
  return count;
}

/** The names under which `source` is handed something: its parameters and destructured names, less those it declares or imports itself. */
function namesHandedTo(source: ts.SourceFile): Set<string> {
  const [handed, declared] = [new Set<string>(), new Set<string>()];
  eachNode(source, (node) => {
    if (ts.isParameter(node) || ts.isBindingElement(node)) noteName(node.name, handed);
    if (ts.isImportSpecifier(node) || ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node)) noteName(node.name, declared);
  });
  return handed.difference(declared);
}

/** Note in `names` the text of `name`, unless it is a pattern, whose own names are noted one by one. */
function noteName(name: ts.Node | undefined, names: Set<string>): void {
  if (name !== undefined && ts.isIdentifier(name)) names.add(name.text);
}

/** Hand `visit` every node of the syntax under `node` that runs, types left out. Of an import declaration only the names it binds are handed on: they are where another name for a function starts. */
function eachNode(node: ts.Node, visit: NodeVisit): void {
  if (ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return;
  visit(node);
  if (ts.isImportDeclaration(node)) node.importClause?.namedBindings?.forEachChild(visit);
  else ts.forEachChild(node, (child) => eachNode(child, visit));
}

/** Note in `aliases` the other name `node` gives a synchronous function: an import's or a destructuring's new name, the parameter or binding it is the default of, or a variable that holds it. */
function noteAlias(node: ts.Node, aliases: Set<string>): void {
  if (!canRename(node) || !ts.isIdentifier(node.name)) return;
  const taken = ts.isParameter(node) || ts.isVariableDeclaration(node) ? undefined : node.propertyName;
  const fallback = ts.isImportSpecifier(node) ? undefined : node.initializer;
  if (isSynchronousReference(taken) || isSynchronousReference(fallback)) aliases.add(node.name.text);
}

const canRename = (node: ts.Node): node is ts.ImportSpecifier | ts.BindingElement | ts.ParameterDeclaration | ts.VariableDeclaration =>
  [ts.isImportSpecifier, ts.isBindingElement, ts.isParameter, ts.isVariableDeclaration].some((isKind) => isKind(node));

/** Whether `node` is a synchronous function by its own name: `readFileSync` or `fs.readFileSync`. */
function isSynchronousReference(node: ts.Node | undefined): boolean {
  if (node === undefined) return false;
  if (ts.isPropertyAccessExpression(node)) return SYNCHRONOUS.has(node.name.text);
  return ts.isIdentifier(node) && SYNCHRONOUS.has(node.text);
}

/** How many synchronous calls `node` itself makes or hands on, `aliases` being the module's other names for them. */
function callsAt(node: ts.Node, aliases: ReadonlySet<string>): number {
  if (ts.isIdentifier(node)) return Number((SYNCHRONOUS.has(node.text) || aliases.has(node.text)) && !isOnlyAName(node));
  if (ts.isPropertyAccessExpression(node)) return Number(SYNCHRONOUS.has(node.name.text));
  if (ts.isExportDeclaration(node)) return reExported(node);
  return ts.isCallExpression(node) ? Number(isSqlCall(node)) : 0;
}

/** Whether `node` names a property or a declaration, rather than use what the name holds. */
function isOnlyAName(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isBindingElement(parent)) return parent.initializer !== node;
  if (ts.isExportSpecifier(parent)) return true;
  const isNamed = ts.isPropertyAccessExpression(parent) || ts.isPropertyAssignment(parent) || ts.isMethodDeclaration(parent) || ts.isPropertyDeclaration(parent)
    || ts.isParameter(parent) || ts.isVariableDeclaration(parent) || ts.isFunctionDeclaration(parent);
  return isNamed && parent.name === node;
}

/**
 * The synchronous calls an export passes on by name: another module's, or its own imports.
 * @param declaration the export
 * @param declaration.exportClause the names it passes on, if it names any
 * @param declaration.isTypeOnly whether it passes on types alone
 */
function reExported({ exportClause, isTypeOnly }: ts.ExportDeclaration): number {
  if (isTypeOnly || exportClause === undefined || !ts.isNamedExports(exportClause)) return 0;
  return exportClause.elements.filter((each) => !each.isTypeOnly && SYNCHRONOUS.has((each.propertyName ?? each.name).text)).length;
}

function isSqlCall({ expression, arguments: given }: ts.CallExpression): boolean {
  if (!ts.isPropertyAccessExpression(expression)) return false;
  const method = expression.name.text;
  if (PREPARES.has(method)) return given.length > 0;
  const isDatabase = DATABASE.test(expression.expression.getText());
  if (method === "close") return isDatabase;
  return method === "exec" && (given.length > 1 || isDatabase);
}

/**
 * How the counts found stand against the counts listed: each module over its count or not listed at all, and each listed count that is higher than the module needs.
 * A difference the change took over from its base is not its own, so it fails nothing: a count no higher than the base's, and a listed count too high that the base listed for the same calls.
 * @param found the calls of each reached module that makes any
 * @param listed the baseline's counts
 * @param atBase reads the base, asked only when `found` and `listed` differ; null when it cannot be read, and every difference then counts
 */
export function judgeCounts(found: CallCounts, listed: CallCounts, atBase: ReadBase = () => null): CountJudgement {
  const over = Object.keys(found).filter((file) => countIn(found, file) > countIn(listed, file));
  const unneeded = Object.keys(listed).filter((file) => !(listed[file] <= countIn(found, file)));
  const base = over.length + unneeded.length > 0 ? atBase() : null;
  const isInherited = (file: string): boolean => base !== null && countIn(base.listed, file) === countIn(listed, file) && countIn(base.found, file) === countIn(found, file);
  return {
    over: over.filter((file) => base === null || countIn(found, file) > countIn(base.found, file)).map((file) => `${file}: ${found[file]} synchronous calls, ${countIn(listed, file)} listed`),
    unneeded: unneeded.filter((file) => !isInherited(file)).map((file) => `${file}: ${listed[file]} listed, ${countIn(found, file)} made`),
  };
}

const countIn = (counts: CallCounts, file: string): number => (Object.hasOwn(counts, file) ? counts[file] : 0);
