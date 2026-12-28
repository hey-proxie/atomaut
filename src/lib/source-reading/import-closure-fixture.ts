/**
 * What a script of this repository loads when it starts, read with the same graph the test selection reads (`scripts/rstest/import-graph.ts`): for a test that holds what a process must not load (HEY-389).
 *
 * @module
 */
import { join } from "node:path";

import { loadSources, readImportsOf } from "../../../scripts/rstest/import-graph.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..");

/**
 * Each file `path` (repo-relative) loads or names by a relative path, itself included, at any depth, with its text without comments.
 * @param path the file the walk starts from
 * @param closure the files walked so far, added to here
 */
export function closureOf(path: string, closure = new Map<string, string>()): Map<string, string> {
  const [source] = closure.has(path) ? [] : loadSources(ROOT, [path]);
  if (source === undefined) return closure;
  closure.set(path, source.text);
  for (const next of readImportsOf(ROOT, source)) closureOf(next, closure);
  return closure;
}
