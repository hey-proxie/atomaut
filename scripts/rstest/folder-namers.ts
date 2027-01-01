/** Who reads a data file through its folder: a module that names the folder in a relative path literal, `"../../evals/review/"` say (HEY-662). Part of `select-tests.ts`. */
import { posix } from "node:path";

import { relativePathLiterals } from "./import-graph.ts";
import type { ImporterMap, SourceText } from "./index.types.ts";

/** The roots that hold data and no source, outside the source roots. */
const DATA_ROOTS = ["evals/", "journeys/"] as const;

export const isUnderDataRoot = (path: string): boolean => DATA_ROOTS.some((root) => path.startsWith(root));

/**
 * `importers` with an edge to each changed file under the data roots from every source that names a folder holding it, at any depth.
 * @param importers the import graph of the tree
 * @param sources the text of each source file in the checkout
 * @param changed the changed paths
 */
export function withFolderNamers(importers: ImporterMap, sources: readonly SourceText[], changed: readonly string[]): ImporterMap {
  const data = changed.filter(isUnderDataRoot);
  if (data.length === 0) return importers;
  const named = sources.map((source) => ({ path: source.path, folders: dataFoldersNamed(source) }));
  const all = new Map(importers);
  for (const file of data) {
    const namers = named.filter(({ folders }) => folders.some((folder) => file.startsWith(folder))).map(({ path }) => path);
    all.set(file, [...new Set([...(all.get(file) ?? []), ...namers])]);
  }
  return all;
}

/** The folders of the data roots that the source at `path`, whose text is `text`, names, each ending in one `/`. */
function dataFoldersNamed({ path, text }: SourceText): string[] {
  const from = posix.dirname(path);
  return relativePathLiterals(text)
    .map((literal) => `${posix.join(from, literal).replace(/\/$/, "")}/`)
    .filter(isUnderDataRoot);
}
