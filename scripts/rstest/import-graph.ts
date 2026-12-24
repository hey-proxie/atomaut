/**
 * The graph cannot see an import built at run time or a path assembled from parts, so a test that scans the whole tree is not found by the file it scans
 * (`select-tests.ts` runs those on any source change). CI runs every suite, so a test the graph misses is caught there: `check:changed` is the fast check, not the gate.
 */
import { readFileSync, statSync } from "node:fs";
import { dirname, join, posix, relative, resolve, sep } from "node:path";
import { blankComments, isJsxFile } from "../../src/lib/blank-comments.ts";

/** Every file mapped to the files that import it directly, all paths relative to the repository root with `/` separators. */
export type ImporterMap = ReadonlyMap<string, readonly string[]>;

/** The files a graph is built from: their repo-relative path, their text with comments blanked, and the text as written, for what parses it. */
export interface SourceText { path: string; text: string; raw: string }

/** How a file reaches a changed one: the changed file it started from, and the files between (importer first, the changed file last). */
export interface Reach { changed: string; via: readonly string[]; kind: "imports" | "names" }

const SPECIFIER = /(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g;
/** What stands between `type` and `from`: `{ A }`, `* as A` or `A`, and nothing else, so that `import type` in JSX text, or a type alias with no semicolon, takes no statement below it (HEY-128). */
const TYPE_CLAUSE = /\{[^{}'";]*\}|\*(?:\s*as\s+[^\s;'"{}]+)?|[^\s;'"{}*<>=,]+/.source;
/**
 * A statement that imports or re-exports types only (`import type { X } from "./x.ts"`, `export type { X } from "./x.ts"`). TypeScript erases it, so the file it names never runs because of it,
 * and no test's behaviour can change through it; a type the change breaks is the whole-program typecheck's to find, and it always runs (A11-512). Before this, one `import type` in
 * `worker-files.ts` put 638 tests behind every change to `board-view/pull-status-and-notes.ts`. `import type from "./x"` is a value import of a default named `type`, so `type` must be
 * followed by something other than `from`. A mixed `import { type A, b }` is a value import and stays an edge.
 */
const TYPE_ONLY_STATEMENT = new RegExp(String.raw`\b(?:import|export)\s+type\s+(?!from\b)(?:${TYPE_CLAUSE})\s*\bfrom\s*['"][^'"]+['"]`, "g");
/**
 * A string literal that is a relative path (`./x`, `../x/y.ts`), with no space or interpolation in it. A test that runs or reads a file without importing it is an edge too
 * (a `new URL` or a `spawn` argument names the path), so a string literal that resolves to a file is read as a reference to it.
 */
const RELATIVE_PATH_LITERAL = /['"`](\.{1,2}\/[^'"`\s${}]+)['"`]/g;
const EXTENSION_TRIES = ["", ".ts", ".tsx", ".mjs", ".js"] as const;

const toRepoPath = (root: string, absolute: string): string => relative(root, absolute).split(sep).join(posix.sep);

const isFile = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isFile() === true;

/**
 * Read every file in `paths` (repo-relative), as written and with its comments blanked, a `.tsx` or `.jsx` file with JSX (HEY-128). A path with no file is skipped: `git ls-files` lists a tracked file deleted in the working tree, and its importers are
 * reached through the specifier they keep. Any other failure (permission, a directory, an I/O error) THROWS, naming the path: a file the graph could not read looks like a file with no imports,
 * and the tests that import the changed file through it would be left out without a word.
 * @param root the repository root the paths are relative to
 * @param paths the repo-relative paths to read
 */
export function loadSources(root: string, paths: readonly string[]): SourceText[] {
  return paths.flatMap((path) => {
    try {
      const raw = readFileSync(join(root, path), "utf8");
      return [{ path, text: blankComments(raw, { jsx: isJsxFile(path) }), raw }];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw new Error(`check:changed cannot read ${path}, so the import graph would silently omit its imports: ${(error as Error).message}`, { cause: error });
    }
  });
}

/**
 * The reversed graph: for each file, the files that import it directly.
 * @param root the repository root the sources' paths are relative to
 * @param sources the files whose imports are read
 */
export function buildImporterMap(root: string, sources: readonly SourceText[]): ImporterMap {
  const importers = new Map<string, string[]>();
  for (const source of sources) {
    for (const target of readImportsOf(root, source)) noteImporter({ importers, target, path: source.path });
  }
  return importers;
}

function noteImporter({ importers, target, path }: { importers: Map<string, string[]>; target: string; path: string }): void {
  const known = importers.get(target);
  if (known === undefined) importers.set(target, [path]);
  else known.push(path);
}

/**
 * The repo-relative files `file` imports by a relative specifier, or names in a relative path string literal that resolves to a file.
 * @param root the repository root the file's path is relative to
 * @param file the file whose imports are read
 */
export function readImportsOf(root: string, file: SourceText): string[] {
  const absolute = join(root, file.path);
  const text = file.text.replace(TYPE_ONLY_STATEMENT, "");
  const imported = [...text.matchAll(SPECIFIER)].flatMap((match) => resolveSpecifier(absolute, match[1]));
  const named = [...text.matchAll(RELATIVE_PATH_LITERAL)].map((match) => resolve(dirname(absolute), match[1])).filter(isFile);
  return [...new Set([...imported, ...named].map((target) => toRepoPath(root, target)))];
}

/**
 * What one relative specifier points at: the first path that exists, or every path it could have meant when none does (the file was deleted or moved).
 * @param fromFile the absolute path of the importing file
 * @param specifier the relative specifier as written
 */
export function resolveSpecifier(fromFile: string, specifier: string): string[] {
  const candidates = candidatePaths(fromFile, specifier);
  const found = candidates.find(isFile);
  return found === undefined ? candidates : [found];
}

/**
 * The paths a relative specifier could mean, in the order Node and the tool's own closure walk try them.
 * @param fromFile the absolute path of the importing file
 * @param specifier the relative specifier as written
 */
function candidatePaths(fromFile: string, specifier: string): string[] {
  const raw = resolve(dirname(fromFile), specifier);
  return [...EXTENSION_TRIES.map((extension) => `${raw}${extension}`), join(raw, "index.ts")];
}

/**
 * Every file that reaches one of `changed`: by importing it, at any depth, or by naming its path (and then every file that imports that one).
 * A changed file is not in the result unless another changed file reaches it.
 * A file that names a path in prose is reached, and the files that import IT are reached only when the name is a path something reads.
 * @param importers the reversed graph, from {@link buildImporterMap}
 * @param sources the files whose text is searched for names
 * @param given the repo-relative paths that changed, and the optional settings
 * @param given.changed the repo-relative paths that changed
 * @param given.followNamers whether a file that names a changed path is followed to its importers, every name by default
 */
export function filesReaching(importers: ImporterMap, sources: readonly SourceText[], { changed, followNamers }: { changed: readonly string[]; followNamers?: (changed: string) => boolean }): Map<string, Reach> {
  const reached = new Map<string, Reach>();
  for (const seed of changed) walkImporters(importers, { seed, firstHop: importers.get(seed) ?? [], reached, kind: "imports" });
  for (const seed of changed) {
    noteNamingSeed({ seed, sources, importers, reached, followNamers });
  }
  return reached;
}

/**
 * Reaches the files that name one changed path, and the files that import them when the name is followed.
 * @param given the changed path and the state the walk shares
 * @param given.seed the changed path being named
 * @param given.sources the files whose text is searched for names
 * @param given.importers the reversed graph
 * @param given.reached the files reached so far, added to here
 * @param given.followNamers whether a naming file is followed to its importers
 */
function noteNamingSeed({ seed, sources, importers, reached, followNamers }: { seed: string; sources: readonly SourceText[]; importers: ImporterMap; reached: Map<string, Reach>; followNamers?: (changed: string) => boolean; }): void {
  const naming = sourcesNaming(sources, seed).filter((path) => !reached.has(path));
  if (followNamers?.(seed) ?? true) {
    for (const path of naming) walkImporters(importers, { seed, firstHop: [path], reached, kind: "names" });
  } else {
    for (const path of naming) reached.set(path, { changed: seed, via: [seed], kind: "names" });
  }
}

/**
 * Walk the importers breadth-first from `seed`, recording for each file reached the chain that reached it.
 * The walk goes at any depth: one that stopped at the first hop would select only a leaf's direct importers, and miss every test that reaches the leaf through a helper.
 * @param importers the reversed graph
 * @param given the changed path the walk starts from, the files it starts with, and the state it shares
 * @param given.seed the changed path the walk starts from
 * @param given.firstHop the files the walk starts with, the seed's direct importers or its namers
 * @param given.reached the files reached so far, added to here
 * @param given.kind whether the walk follows imports or names
 */
function walkImporters(importers: ImporterMap, { seed, firstHop, reached, kind }: { seed: string; firstHop: readonly string[]; reached: Map<string, Reach>; kind: Reach["kind"] }): void {
  let frontier: Hop[] = firstHop.map((file) => ({ file, via: [seed] }));
  while (frontier.length > 0) frontier = frontier.flatMap((hop) => visit(importers, hop, { reached, changed: seed, kind }));
}

type Hop = Readonly<{ file: string; via: readonly string[] }>;
type Walk = Readonly<{ reached: Map<string, Reach>; changed: string; kind: Reach["kind"] }>;

function visit(importers: ImporterMap, { file, via }: Hop, { reached, changed, kind }: Walk): Hop[] {
  if (reached.has(file)) return [];
  reached.set(file, { changed, via, kind });
  return (importers.get(file) ?? []).map((importer) => ({ file: importer, via: [file, ...via] }));
}

/**
 * The sources whose text names `path` as a string, other than `path` itself: a test that reads a file by its path covers a change to it.
 * @param sources the files whose text is searched
 * @param path the repo-relative path being named
 */
export function sourcesNaming(sources: readonly SourceText[], path: string): string[] {
  return sources.filter((source) => source.path !== path && source.text.includes(path)).map((source) => source.path);
}
