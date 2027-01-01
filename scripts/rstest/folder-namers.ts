/** Who reads a file under the data roots (HEY-662): a module that names a folder holding it in a relative path literal, `"../../evals/review/"` say, and which of those files a test reaches. Part of `select-tests.ts`. */
import { posix } from "node:path";

import { relativePathLiterals } from "./import-graph.ts";
import type { ImporterMap, SourceText } from "./index.types.ts";
import type { ReachOf, SelectionInput } from "./select-tests.types.ts";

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

/**
 * The changed files under the data roots that a suite test reaches. Each is asked alone, because `reached` credits a file that several changed ones lead to only to the first;
 * by import before name, which is quick, so that only a file no test imports has every source searched for its path.
 * @param input what the selection is made from
 * @param input.changed the changed paths
 * @param input.testFiles every test file in the suite
 * @param input.sources the text of each source file in the checkout
 * @param reachOf what one changed path reaches, its path searched for in the sources given
 */
export function testedData({ changed, testFiles, sources }: Pick<SelectionInput, "changed" | "testFiles" | "sources">, reachOf: ReachOf): ReadonlySet<string> {
  const suite = new Set(testFiles);
  const isTested = (path: string): boolean => [[], sources].some((searched) => reachOf(path, searched).keys().some((file) => suite.has(file)));
  return new Set(changed.filter((path) => isUnderDataRoot(path) && isTested(path)));
}

/** The folders of the data roots that the source at `path`, whose text is `text`, names, each ending in one `/`. */
function dataFoldersNamed({ path, text }: SourceText): string[] {
  const from = posix.dirname(path);
  return relativePathLiterals(text)
    .map((literal) => `${posix.join(from, literal).replace(/\/$/, "")}/`)
    .filter(isUnderDataRoot);
}
