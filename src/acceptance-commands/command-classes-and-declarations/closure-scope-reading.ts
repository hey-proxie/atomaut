/**
 * How the closure walk reads one module: its parse, the code that can run for the names reached, the names it reaches through its imports, and the memo that keeps each answer while the tree does not change.
 */
import { tryResolveTypescript } from "../../lib/resolve-typescript.ts";
import type { TypescriptResolution } from "../../lib/resolve-typescript.types.ts";
import { readFileSync } from "node:fs";
import { blankComments } from "../../lib/blank-comments.ts";
import { localImports, importedNamesFor } from "../../lib/local-import-closure.ts";
import { toolImports } from "../../lib/installed-tool-imports.ts";

/**
 * `typescript` is loaded only when a closure is actually scanned. A static import would break the entries that run before `pnpm install`, where a package specifier fails. When no parser is available the fallback over-charges, which is the safe direction for a guard whose other failure would run a test reading `runs/`. `acorn` is not used, because it resolves here only as another package's transitive dependency.
 */
let typescriptResolution: TypescriptResolution | undefined = undefined;

export type StatementFacts = { identifiers: string[], isGuard: boolean, functionName: string | null, isFunction: boolean };

/**
 * What `referencedNames` needs of each top-level statement, read off the tree once per parse, since `reachableScope` asks again at every step of its fixpoint. It is keyed on the parsed source, so a changed file can never read an old answer. Import and export declarations are not counted here: they bind or list a name and run nothing.
 */
const statementFacts: WeakMap<import("typescript").SourceFile, StatementFacts[]> = new WeakMap();

/**
 * `visited` is every file each entry's walk read, so an entry's answer can only change if one of those did, which is what lets a caller reuse it. `parser` is the answer to use instead of resolving `typescript` from this process's cwd, for a caller that knows it has none.
 */
export type ClosureMemo = { sources: Map<string, { text: string, codeOnly: string }>, parsed: Map<string, import("typescript").SourceFile>, scopes: Map<string, { scope: string, codeScope: string, referenced: Set<string> | null, matches: Map<number, RegExpExecArray | null> }>, edges: Map<string, { target: string, names: Set<string> }[]>, visited: Map<string, Set<string>>,
  parser?: TypescriptResolution };

/** An entry's text with its comments blanked, and the file it is: the name says which grammar (`.tsx`, say) the parser reads it by. */
export type EntryCode = Readonly<{ codeOnly: string; fileName: string; }>;

/**
 * Blanks the content of the entry's strings, using the parser the memo holds. With no parser it is left whole, so a call in a string reads as a use, the safe direction.
 * @param entry the entry's code and file name
 * @param entry.codeOnly the entry's text with comments blanked
 * @param entry.fileName the entry's file name, which says which grammar its parser reads
 * @param memo the parse and scan state shared by the caller
 */
export function withoutStringContent({ codeOnly, fileName }: EntryCode, memo: ClosureMemo): string {
  const { typescript: ts } = loadResolution(memo);
  return ts === null ? codeOnly : blankStringContent(ts, parsedSource({ memo, ts, file: fileName, codeOnly }), codeOnly);
}

export function sourceOf(memo: ClosureMemo, file: string): { text: string; codeOnly: string; } {
  const held = memo.sources.get(file);
  if (held !== undefined) return held;
  const text = readFileSync(file, "utf8");
  const read = { text, codeOnly: blankComments(text) };
  memo.sources.set(file, read);
  return read;
}

export function loadResolution(memo: ClosureMemo): TypescriptResolution {
  if (memo.parser !== undefined) return memo.parser;
  typescriptResolution ??= tryResolveTypescript();
  return typescriptResolution;
}

/**
 * Two entries that reach the same module by the same names share one answer, and that sharing is the whole saving.
 * @param memo the memo the answer is kept in
 * @param visit the file being scanned
 * @param visit.file the file's path
 * @param visit.codeOnly the file's text with comments blanked
 * @param visit.names the names reached in the file
 * @param visit.isEntry whether the file is the entry
 */
export function scopeFor(memo: ClosureMemo, { file, codeOnly, names, isEntry }: { file: string; codeOnly: string; names: Set<string>; isEntry: boolean; }) {
  const key = `${isEntry ? "entry" : "module"}\0${file}\0${[...names].sort().join(",")}`;
  let held = memo.scopes.get(key);
  if (held === undefined) {
    held = { ...(isEntry ? entryScope(codeOnly, file, memo) : reachableScope({ codeOnly, fileName: file, imported: names, memo })), matches: new Map() };
    memo.scopes.set(key, held);
  }
  return held;
}

/**
 * The entry is scanned whole, so its `referenced` set is every identifier in it. Without a parser there is nothing to read.
 * @param codeOnly the entry's text with comments blanked
 * @param fileName the entry's file name
 * @param memo the memo the parse is kept in
 */
function entryScope(codeOnly: string, fileName: string, memo: ClosureMemo): { scope: string; codeScope: string; referenced: Set<string> | null; } {
  const { typescript: ts } = loadResolution(memo);
  if (ts === null) return { scope: codeOnly, codeScope: codeOnly, referenced: null };
  const source = parsedSource({ memo, ts, file: fileName, codeOnly });
  return { scope: codeOnly, codeScope: blankStringContent(ts, source, codeOnly), referenced: referencedNames(ts, source, null) };
}

/**
 * Parsed once per file and kept in the memo. It has no parent pointers, since nothing here walks upward.
 * @param given the file, its text with comments blanked, and the memo the parse is kept in
 * @param given.memo the memo the parse is kept in
 * @param given.ts the TypeScript module
 * @param given.file the file's name
 * @param given.codeOnly the file's text with comments blanked
 */
function parsedSource({ memo, ts, file, codeOnly }: { memo: ClosureMemo; ts: typeof import("typescript"); file: string; codeOnly: string; }) {
  let source = memo.parsed.get(file);
  if (source === undefined) {
    source = ts.createSourceFile(file, codeOnly, ts.ScriptTarget.Latest, false);
    memo.parsed.set(file, source);
  }
  return source;
}

/**
 * @param ts the TypeScript module
 * @param source the parsed file
 * @param kept the names reached in the file, or null for the entry, where all of it runs
 */
function referencedNames(ts: typeof import("typescript"), source: import("typescript").SourceFile, kept: Set<string> | null): Set<string> {
  const scanned = topLevelStatements(ts, source).filter((statement) => isScanned(statement, kept));
  return new Set(scanned.flatMap(({ identifiers }) => [...identifiers]));
}

function isScanned({ isGuard, functionName, isFunction }: StatementFacts, kept: Set<string> | null): boolean {
  if (kept === null) return true;
  if (isGuard) return false;
  return !isFunction || (functionName !== null && kept.has(functionName));
}

function topLevelStatements(ts: typeof import("typescript"), source: import("typescript").SourceFile) {
  const held = statementFacts.get(source);
  if (held !== undefined) return held;
  const facts: StatementFacts[] = [];
  ts.forEachChild(source, (statement) => {
    if (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) return;
    facts.push(statementFactsOf(ts, statement, source));
  });
  statementFacts.set(source, facts);
  return facts;
}

function statementFactsOf(ts: typeof import("typescript"), statement: import("typescript").Node, source: import("typescript").SourceFile): StatementFacts {
  const isFunction = ts.isFunctionDeclaration(statement);
  return {
    identifiers: identifiersIn(ts, statement), isGuard: isEntryGuard(ts, statement, source), isFunction,
    functionName: isFunction && statement.name ? statement.name.text : null,
  };
}

function identifiersIn(ts: typeof import("typescript"), statement: import("typescript").Node): string[] {
  const identifiers: string[] = [];
  const collect = (node: import("typescript").Node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isIdentifier(node)) identifiers.push(node.text);
    ts.forEachChild(node, collect);
  };
  collect(statement);
  return identifiers;
}

/**
 * A top-level `if` whose condition reads `import.meta.url` runs its body only when the module is the entry, so nothing in it is reached by an import.
 * @param ts the TypeScript module
 * @param node the top-level statement
 * @param source the parsed file
 */
function isEntryGuard(ts: typeof import("typescript"), node: import("typescript").Node, source: import("typescript").SourceFile) {
  return ts.isIfStatement(node) && node.expression.getText(source).includes("import.meta.url");
}

/**
 * A call-shaped pattern is matched on this copy, so a sentence naming `runsRoot()` inside a string is not charged as a read. Quotes and newlines are kept, so offsets and line numbers still hold, and a substitution inside a template is code and stays.
 * @param ts the TypeScript module
 * @param source the parsed file
 * @param text the file's text
 */
function blankStringContent(ts: typeof import("typescript"), source: import("typescript").SourceFile, text: string): string {
  const spans: [number, number][] = [];
  const visit = (node: import("typescript").Node) => {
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
    out += text.slice(from, start) + text.slice(start, end).replace(/[^\n]/g, " ");
    from = end;
  }
  return out + text.slice(from);
}

/**
 * Only what can run is kept: the module's top level, the bodies of the names its importer uses, and any function those reach by name, grown to a fixpoint, since a kept body calling a local helper keeps the helper. Importing a name does not reach it, and neither does an import or export declaration or a top-level `if` on `import.meta.url`, the entry guard, which runs only when the file is the entry. With no parser every bound name is followed, which over-charges, the safe direction. The module is parsed rather than brace-matched, since a hand-rolled matcher fails in the direction that looks like success. Bodies are replaced by spaces of the same length, so line numbers still hold.
 * @param given the file's text, the names the importing file's reachable code uses from it, and the memo
 * @param given.codeOnly the file's text, comments already stripped
 * @param given.fileName the file's name, for the parser's diagnostics only
 * @param given.imported the names the importing file's reachable code uses from this module
 * @param given.memo the parse is kept here, so a file reached from many entries is parsed once
 */
function reachableScope({ codeOnly, fileName, imported, memo = createClosureMemo() }: { codeOnly: string; fileName: string; imported: Set<string>; memo?: ClosureMemo; }): { scope: string; codeScope: string; referenced: Set<string> | null; } {
  const { typescript: ts } = loadResolution(memo);
  if (ts === null) return { scope: codeOnly, codeScope: codeOnly, referenced: null };
  const source = parsedSource({ memo, ts, file: fileName, codeOnly });
  const kept = new Set(imported);
  for (let size = -1; size !== kept.size;) {
    size = kept.size;
    for (const name of referencedNames(ts, source, kept)) kept.add(name);
  }
  const scope = blankUnkept({ ts, source, codeOnly, kept });
  return { scope, codeScope: blankStringContent(ts, source, scope), referenced: referencedNames(ts, source, kept) };
}

/**
 * A memo holds the per-file results for as long as the caller says the tree is not changing, so a scan of many entries does not reparse the same modules. It is passed, never global, since a module-level cache would answer for the old text when a fixture is rewritten. Scopes are keyed by what decides them, not by the entry that asked.
 * @param options the memo's options
 * @param options.parser the parser to use instead of resolving `typescript`, if the caller already knows it
 */
export function createClosureMemo({ parser }: { parser?: TypescriptResolution; } = {}): ClosureMemo {
  return { sources: new Map(), parsed: new Map(), scopes: new Map(), edges: new Map(), visited: new Map(), ...(parser === undefined ? {} : { parser }) };
}

/**
 * Blanks every body that `kept` does not reach. A declaration is blanked whole, signature included, since `export function runsRoot() {` matches a call-shaped pattern as a real call does. An expression's body alone is blanked, since what surrounds it may be top-level code that really runs. A nested function inside a blanked body needs no separate blanking. The bodies are sliced rather than spread into a character array, since this runs once per file per set of names and the spread was the largest cost left.
 * @param given the parsed file, its text with comments stripped, and the names reached
 * @param given.ts the TypeScript module
 * @param given.source the parsed file
 * @param given.codeOnly the file's text, comments already stripped
 * @param given.kept the names reached, whose declarations are kept
 */
function blankUnkept({ ts, source, codeOnly, kept }: { ts: typeof import("typescript"); source: import("typescript").SourceFile; codeOnly: string; kept: Set<string>; }): string {
  return blankSpans(codeOnly, unkeptBodySpans(ts, source, kept));
}

type UnkeptScan = { ts: typeof import("typescript"); source: import("typescript").SourceFile; kept: Set<string>; bodies: [number, number][]; };

function unkeptBodySpans(ts: typeof import("typescript"), source: import("typescript").SourceFile, kept: Set<string>): [number, number][] {
  const state: UnkeptScan = { ts, source, kept, bodies: [] };
  ts.forEachChild(source, (node) => visitUnkept(state, node));
  return state.bodies;
}

function visitUnkept(state: UnkeptScan, node: import("typescript").Node): void {
  const body = (node as { body?: import("typescript").Node }).body;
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

function isDeclarationWithBody(ts: typeof import("typescript"), node: import("typescript").Node): boolean {
  return ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node)
    || ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node);
}

function isReachedDeclaration(ts: typeof import("typescript"), node: import("typescript").Node, kept: Set<string>): boolean {
  return ts.isFunctionDeclaration(node) && node.name !== undefined && kept.has(node.name.text);
}

function isFunctionOrArrow(ts: typeof import("typescript"), node: import("typescript").Node): boolean {
  return ts.isFunctionExpression(node) || ts.isArrowFunction(node);
}

/**
 * The patterns carry no `g` flag, so a match is a pure function of the text and is kept once per scope.
 * @param scope the scope the answer is kept in
 * @param scope.matches the answers so far, by pattern index
 * @param query the pattern to run
 * @param query.index the pattern's index in the list
 * @param query.pattern the pattern
 * @param query.text the text to match
 */
export function matchOf({ matches }: { matches: Map<number, RegExpExecArray | null>; }, { index, pattern, text }: { index: number; pattern: RegExp; text: string; }) {
  if (!matches.has(index)) matches.set(index, pattern.exec(text));
  return matches.get(index);
}

/**
 * Every file the closure walk follows from `file`, with the names it reaches in each. The tool's own imports are included, since a project reaches the tool through them and `localImports` cannot see them. What an import binds depends on the file alone, so only that is kept; which names are reached depends on the caller.
 * @param file the file whose imports are followed
 * @param referenced the identifiers the file's reachable code uses, or null with no parser
 * @param memo the memo the imports are kept in
 */
export function closureEdges(file: string, referenced: Set<string> | null, memo: ClosureMemo = createClosureMemo()): { target: string; names: Set<string>; }[] {
  let bound = memo.edges.get(file);
  if (bound === undefined) {
    bound = [
      ...localImports(file).map((target) => ({ target, names: new Set(importedNamesFor(file, target)) })),
      ...toolImports(file).map(({ target, names }) => ({ target, names: new Set(names) })),
    ];
    memo.edges.set(file, bound);
  }
  return bound.map(({ target, names }) => ({ target, names: keepReferenced([...names], referenced) }));
}

/**
 * The names of `bound` that reachable code actually uses. With no parser every bound name is kept, which over-charges.
 * @param bound the names an import binds
 * @param referenced the identifiers the reachable code uses, or null with no parser
 */
function keepReferenced(bound: string[], referenced: Set<string> | null): Set<string> {
  return new Set(referenced === null ? bound : bound.filter((name) => referenced.has(name)));
}
