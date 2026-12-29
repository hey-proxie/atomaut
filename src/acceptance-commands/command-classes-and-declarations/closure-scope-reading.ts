/**
 * How the closure walk reads one module: its parse, the code that can run for the names reached, the names it reaches through its imports, and the memo that keeps each answer while the tree does not change.
 * Which names are used and what text is blanked are in `closure-scope-reading/`.
 */
import { readFileSync } from "node:fs";

import { blankComments } from "../../lib/blank-comments.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { importedNamesFor, localImports } from "../../lib/local-import-closure.ts";
import { toolImports } from "../../lib/source-reading/installed-tool-imports.ts";
import { tryResolveTypescript } from "../../lib/source-reading/resolve-typescript.ts";
import type { TypescriptResolution } from "../../lib/source-reading/resolve-typescript.types.ts";
import type { ClosureEdge, ClosureMemo, ClosureMemoOptions, MatchCache, ParsedSourceRequest, PatternQuery, ReachableScopeRequest, ScopeAnswer, ScopeReading, ScopeVisit, SourceText, TypescriptCache } from "./closure-scope-reading.types.ts";
import { blankStringContent, blankUnkept } from "./closure-scope-reading/blanked-text.ts";
import { referencedNames } from "./closure-scope-reading/referenced-names.ts";

/**
 * `typescript` is loaded only when a closure is actually scanned. A static import would break the entries that run before `pnpm install`, where a package specifier fails. When no parser is available the fallback over-charges, which is the safe direction for a guard whose other failure would run a test reading `runs/`. `acorn` is not used, because it resolves here only as another package's transitive dependency.
 */
const typescriptCache: TypescriptCache = {};

export function sourceOf(memo: ClosureMemo, file: string): SourceText {
  const held = memo.sources.get(file);
  if (held !== undefined) return held;
  const text = readFileSync(file, "utf8");
  const read = { text, codeOnly: blankComments(text) };
  memo.sources.set(file, read);
  return read;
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
export function scopeFor(memo: ClosureMemo, { file, codeOnly, names, isEntry }: ScopeVisit): ScopeAnswer {
  const key = `${isEntry ? "entry" : "module"}\0${file}\0${[...names].toSorted(compareCodeUnits).join(",")}`;
  let held = memo.scopes.get(key);
  if (held === undefined) {
    held = { ...sharingTexts(memo, isEntry ? entryScope(codeOnly, file, memo) : reachableScope({ codeOnly, fileName: file, imported: names, memo })), matches: new Map() };
    memo.scopes.set(key, held);
  }
  return held;
}

/**
 * The reading with each of its two texts held once. A file is read once for every set of names its importers use, and most of those readings come out the same: kept apart, the copies were 200 of 330 million characters over this repository.
 * @param memo the scan's memo
 * @param memo.texts every text a reading of the scan holds, each once
 * @param reading the reading just made
 * @param reading.scope the module's text with the bodies that cannot run blanked
 * @param reading.codeScope that text with the strings' content blanked
 * @param reading.referenced the names reached in it
 */
function sharingTexts({ texts }: ClosureMemo, { scope, codeScope, referenced }: ScopeReading): ScopeReading {
  const shared = (text: string): string => texts.get(text) ?? (texts.set(text, text), text);
  return { scope: shared(scope), codeScope: shared(codeScope), referenced };
}

/**
 * The entry is scanned whole, so its `referenced` set is every identifier in it. Without a parser there is nothing to read.
 * @param codeOnly the entry's text with comments blanked
 * @param fileName the entry's file name
 * @param memo the memo the parse is kept in
 */
function entryScope(codeOnly: string, fileName: string, memo: ClosureMemo): ScopeReading {
  const { typescript: ts } = loadResolution(memo);
  if (ts === null) return { scope: codeOnly, codeScope: codeOnly, referenced: null };
  const source = parsedSource({ memo, ts, file: fileName, codeOnly });
  return { scope: codeOnly, codeScope: blankStringContent(ts, source, codeOnly), referenced: referencedNames(ts, source, null) };
}

export function loadResolution(memo: ClosureMemo): TypescriptResolution {
  if (memo.parser !== undefined) return memo.parser;
  typescriptCache.resolution ??= tryResolveTypescript();
  return typescriptCache.resolution;
}

/**
 * Parsed once per file and kept in the memo. It has no parent pointers, since nothing here walks upward.
 * @param given the file, its text with comments blanked, and the memo the parse is kept in
 * @param given.memo the memo the parse is kept in
 * @param given.ts the TypeScript module
 * @param given.file the file's name
 * @param given.codeOnly the file's text with comments blanked
 */
function parsedSource({ memo, ts, file, codeOnly }: ParsedSourceRequest) {
  let source = memo.parsed.get(file);
  if (source === undefined) {
    source = ts.createSourceFile(file, codeOnly, ts.ScriptTarget.Latest, false);
    memo.parsed.set(file, source);
  }
  return source;
}

/**
 * Only what can run is kept: the module's top level, the bodies of the names its importer uses, and any function those reach by name, grown to a fixpoint, since a kept body calling a local helper keeps the helper. Importing a name does not reach it, and neither does an import or export declaration or a top-level `if` on `import.meta.url`, the entry guard, which runs only when the file is the entry. With no parser every bound name is followed, which over-charges, the safe direction. The module is parsed rather than brace-matched, since a hand-rolled matcher fails in the direction that looks like success. Bodies are replaced by spaces of the same length, so line numbers still hold.
 * @param given the file's text, the names the importing file's reachable code uses from it, and the memo
 * @param given.codeOnly the file's text, comments already stripped
 * @param given.fileName the file's name, for the parser's diagnostics only
 * @param given.imported the names the importing file's reachable code uses from this module
 * @param given.memo the parse is kept here, so a file reached from many entries is parsed once
 */
function reachableScope({ codeOnly, fileName, imported, memo = createClosureMemo() }: ReachableScopeRequest): ScopeReading {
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
export function createClosureMemo({ parser }: ClosureMemoOptions = {}): ClosureMemo {
  return { sources: new Map(), parsed: new Map(), scopes: new Map(), edges: new Map(), texts: new Map(), visited: new Map(), ...(parser !== undefined && { parser }) };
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
export function matchOf({ matches }: MatchCache, { index, pattern, text }: PatternQuery) {
  if (!matches.has(index)) matches.set(index, pattern.exec(text));
  return matches.get(index);
}

/**
 * Every file the closure walk follows from `file`, with the names it reaches in each. The tool's own imports are included, since a project reaches the tool through them and `localImports` cannot see them. What an import binds depends on the file alone, so only that is kept; which names are reached depends on the caller.
 * @param file the file whose imports are followed
 * @param referenced the identifiers the file's reachable code uses, or null with no parser
 * @param memo the memo the imports are kept in
 */
export function closureEdges(file: string, referenced: Set<string> | null, memo: ClosureMemo = createClosureMemo()): ClosureEdge[] {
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
