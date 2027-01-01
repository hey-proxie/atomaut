/** Which tests a changed path reaches through what they list: source-tree content for the tree readers, and any other file for the tests that list its folder (HEY-639, HEY-662). Part of `select-tests.ts`. */
import type { Place, SourceAt, SourceText } from "./index.types.ts";
import { listedPlaces } from "./repository-listings.ts";
import type { FolderReading, SelectionInput, TreeReach, TreeReader } from "./select-tests.types.ts";

/** Whether a listing of the place `dir`, `open` or not, sees `path`. */
const isCovered = (path: string, { dir, open }: Place): boolean => {
  const parent = path.slice(0, Math.max(0, path.lastIndexOf("/")));
  return path === dir || parent === dir || (open && (dir === "" || path.startsWith(`${dir}/`)));
};

/**
 * The tests that list a named folder holding one of `paths`, and the `paths` so listed. One that reads the whole tree, or lists only the root, is left out: most of them judge source, and CI runs them all.
 * @param input what the selection is made from
 * @param input.testFiles every test file in the suite
 * @param input.sources the text of each source file in the checkout
 * @param paths the changed paths no other rule follows into folder listings
 */
export function folderReaders({ testFiles, sources }: SelectionInput, paths: readonly string[]): FolderReading {
  const listed = new Set<string>();
  if (paths.length === 0) return { readers: [], listed };
  const byPath = new Map(sources.map((source) => [source.path, source]));
  const readers = testFiles.flatMap((file) => {
    const folders = namedFolders(byPath.get(file), (path) => byPath.get(path));
    for (const path of paths) if (folders.some((folder) => isCovered(path, folder))) listed.add(path);
    return whyRead(file, folders, paths);
  });
  return { readers, listed };
}

/** The folders of the repository the test `source` lists by name, not its root nor the whole tree; `sourceAt` reads the files it imports from. */
function namedFolders(source: SourceText | undefined, sourceAt: SourceAt): Place[] {
  const places = source === undefined ? [] : listedPlaces(source, sourceAt);
  return places === "tree" ? [] : places.filter(({ dir }) => dir !== "");
}

/**
 * Why `file`, whose reading is `reach`, runs for the `changed` paths; empty when nothing it reads changed.
 * @param file the test file
 * @param reach what it reads of the tree
 * @param changed the changed paths it may read
 */
export function whyRead(file: string, reach: TreeReach, changed: readonly string[]): TreeReader[] {
  if (reach === "tree" || reach.some((place) => place.dir === "" && place.open)) return [{ file, why: `reads the whole tree, and ${changed[0]} changed` }];
  for (const path of changed) {
    const place = reach.find((each) => isCovered(path, each));
    if (place !== undefined) return [{ file, why: `reads ${place.dir === "" ? "the root" : place.dir}, and ${path} changed` }];
  }
  return [];
}
