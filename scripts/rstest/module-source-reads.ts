/**
 * The files a test's `moduleSource` calls read, when that is all it takes from the tree-reading helpers (HEY-298).
 *
 * @module
 */
import type { Place } from "./path-places.ts";
import type { SourceText } from "./import-graph.ts";

const HELPER = "source-text-reads.ts";
const CALL = /\bmoduleSource\s*\(/g;
const LITERAL_CALL = /\bmoduleSource\s*\(\s*["']([\w./-]+)\.ts["']\s*\)/g;
const IMPORT_OF_IT = /import\s*\{\s*moduleSource\s*\}\s*from\s*["'][./]*(lib\/)?source-text-reads\.ts["']/;

/**
 * `moduleSource("wake.ts")` reads `src/wake.ts` and `src/wake/`. Null when `source` takes anything else from a module of `readers`, or calls it with anything but a literal.
 */
export function moduleSourcePlaces(source: SourceText, readers: readonly string[]): Place[] | null {
  const others = readers.filter((module) => !module.endsWith(HELPER)).map((module) => module.slice(module.lastIndexOf("/") + 1));
  if (!IMPORT_OF_IT.test(source.text) || others.some((name) => source.text.includes(`/${name}"`))) return null;
  const literals = [...source.text.matchAll(LITERAL_CALL)].map((match) => match[1]);
  if (literals.length !== [...source.text.matchAll(CALL)].length) return null;
  return literals.flatMap((stem) => [{ dir: `src/${stem}.ts`, open: false }, { dir: `src/${stem}`, open: true }]);
}
