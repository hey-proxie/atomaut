/**
 * The files a test's `moduleSource` calls read, when that is all it takes from the tree-reading helpers (HEY-298).
 *
 * @module
 */
import type { Place } from "./path-places.ts";
import type { SourceText } from "./import-graph.ts";

const HELPER = "source-text-reads.ts";
const NAMED = /\bmoduleSource\b/g;
const LITERAL_CALL = /\bmoduleSource\s*\(\s*["']([\w./-]+)\.ts["']\s*\)/g;
const IMPORT_OF_IT = /import\s*\{\s*moduleSource\s*\}\s*from\s*["'][./]*(lib\/)?source-text-reads\.ts["']/;

/**
 * `moduleSource("wake.ts")` reads `src/wake.ts` and `src/wake/`. Null when `source` takes anything else from a module of `readers`, or uses it any way but calling it with a literal.
 */
export function moduleSourcePlaces(source: SourceText, readers: readonly string[]): Place[] | null {
  const others = readers.filter((module) => !module.endsWith(HELPER)).map((module) => module.slice(module.lastIndexOf("/") + 1));
  if (!IMPORT_OF_IT.test(source.text) || others.some((name) => source.text.includes(`/${name}"`))) return null;
  const literals = [...source.text.matchAll(LITERAL_CALL)].map((match) => match[1]);
  const usesBeyondImport = [...source.text.matchAll(NAMED)].length - 1;
  if (literals.length !== usesBeyondImport) return null;
  return literals.flatMap((stem) => [{ dir: `src/${stem}.ts`, open: false }, { dir: `src/${stem}`, open: true }]);
}
