/** Which tests a changed path reaches through what they list, and which list the folder of a changed docs page (HEY-639). Part of `select-tests.ts`. */
import type { Place } from "./index.types.ts";
import { listedPlaces } from "./repository-listings.ts";
import type { SelectionInput, TreeReach, TreeReader } from "./select-tests.types.ts";

/** A page under `docs/`, such as an ADR or a guide: nothing imports it, and a test that lists its folder judges the set of them. */
const DOCS_PAGE = /^docs\/.+\.md$/;

/** Whether a listing of the place `dir`, `open` or not, sees `path`. */
const isCovered = (path: string, { dir, open }: Place): boolean => {
  const parent = path.slice(0, Math.max(0, path.lastIndexOf("/")));
  return path === dir || parent === dir || (open && (dir === "" || path.startsWith(`${dir}/`)));
};

/**
 * The tests that list the folder of a changed docs page. One that reads the whole tree is left out: most of them judge source, and CI runs them all.
 * @param input what the selection is made from
 * @param input.changed the changed paths
 * @param input.testFiles every test file in the suite
 * @param input.sources the text of each source file in the checkout
 */
export function pageReaders({ changed, testFiles, sources }: SelectionInput): TreeReader[] {
  const pages = changed.filter((path) => DOCS_PAGE.test(path));
  if (pages.length === 0) return [];
  const byPath = new Map(sources.map((source) => [source.path, source]));
  return testFiles.flatMap((file) => {
    const source = byPath.get(file);
    const listed = source === undefined ? [] : listedPlaces(source, (path) => byPath.get(path));
    return listed === "tree" ? [] : whyRead(file, listed.filter(({ dir }) => dir === "docs" || dir.startsWith("docs/")), pages);
  });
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
