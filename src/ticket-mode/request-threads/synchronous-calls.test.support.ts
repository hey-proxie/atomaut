/**
 * Test support: how many synchronous disk, program and SQLite calls a module's own text makes. A call is known by the function's name, whatever holds it, so one made through an injected `fs` or a directory stream counts too. A reference counts where a
 * call would, so a function handed on as a default is one, and so is each use of the name it is given. Comments and types are no part of the syntax read.
 */
import * as childProcess from "node:child_process";
import * as fs from "node:fs";
import ts from "typescript";
import type { CallCounts, CountJudgement, NodeVisit, ReadModule } from "./synchronous-calls.types.ts";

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
  const counted = [...files].map((file) => [file, synchronousCalls(file, read(file) ?? "")] as const);
  return Object.fromEntries(counted.filter(([, count]) => count > 0));
}

/**
 * How many synchronous calls the module at `path` makes. A call through another module's function is that module's.
 * @param path the module's path, which says whether it is TSX
 * @param text its source
 */
export function synchronousCalls(path: string, text: string): number {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const aliases = new Set<string>();
  eachNode(source, (node) => noteAlias(node, aliases));
  let count = 0;
  eachNode(source, (node) => { count += callsAt(node, aliases); });
  return count;
}

/** Hand `visit` every node of the syntax under `node` that runs, types left out. Of an import declaration only the names it binds are handed on: they are where another name for a function starts. */
function eachNode(node: ts.Node, visit: NodeVisit): void {
  if (ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return;
  visit(node);
  if (ts.isImportDeclaration(node)) node.importClause?.namedBindings?.forEachChild(visit);
  else ts.forEachChild(node, (child) => eachNode(child, visit));
}

/** Note in `aliases` the other name `node` gives a synchronous function: an import's or a destructuring's new name, or the parameter or binding it is the default of. */
function noteAlias(node: ts.Node, aliases: Set<string>): void {
  if (!ts.isImportSpecifier(node) && !ts.isBindingElement(node) && !ts.isParameter(node)) return;
  if (!ts.isIdentifier(node.name)) return;
  const taken = ts.isParameter(node) ? undefined : node.propertyName;
  const fallback = ts.isImportSpecifier(node) ? undefined : node.initializer;
  if (isSynchronousReference(taken) || isSynchronousReference(fallback)) aliases.add(node.name.text);
}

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
  if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent)) return true;
  const isNamed = ts.isPropertyAccessExpression(parent) || ts.isPropertyAssignment(parent) || ts.isMethodDeclaration(parent) || ts.isPropertyDeclaration(parent)
    || ts.isParameter(parent) || ts.isVariableDeclaration(parent) || ts.isFunctionDeclaration(parent);
  return isNamed && parent.name === node;
}

/** The synchronous calls `declaration`, an export, passes on from another module. */
function reExported(declaration: ts.ExportDeclaration): number {
  const passed = passedOn(declaration);
  return passed.filter((each) => !each.isTypeOnly && SYNCHRONOUS.has((each.propertyName ?? each.name).text)).length;
}

/**
 * What an export passes on by name from another module: nothing for a type-only one.
 * @param declaration the export
 * @param declaration.moduleSpecifier where it passes on from, if anywhere
 * @param declaration.exportClause the names it passes on
 * @param declaration.isTypeOnly whether it passes on types alone
 */
function passedOn({ moduleSpecifier, exportClause, isTypeOnly }: ts.ExportDeclaration): readonly ts.ExportSpecifier[] {
  if (isTypeOnly || moduleSpecifier === undefined || exportClause === undefined) return [];
  return ts.isNamedExports(exportClause) ? exportClause.elements : [];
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
 * @param found the calls of each reached module that makes any
 * @param listed the baseline's counts
 */
export function judgeCounts(found: CallCounts, listed: CallCounts): CountJudgement {
  const listedFor = (file: string): number => (Object.hasOwn(listed, file) ? listed[file]! : 0);
  const over = Object.entries(found).filter(([file, count]) => count > listedFor(file)).map(([file, count]) => `${file}: ${count} synchronous calls, ${listedFor(file)} listed`);
  const unneeded = Object.entries(listed).filter(([file, count]) => !(count <= (found[file] ?? 0))).map(([file, count]) => `${file}: ${count} listed, ${found[file] ?? 0} made`);
  return { over, unneeded };
}
