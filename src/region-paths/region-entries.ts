/**
 * What one Region entry means: the repository key it is prefixed with, its path, and which files it covers. PURE.
 */
import { quotedSection } from "./quoted-paths.ts";
import type { RegionEntry } from "./region-entries.types.ts";
import { extractRegionSection } from "./region-section.ts";

/**
 * `.` and `..` name no directory in the tree: `../x/` is outside it and `../` is all of it.
 * @param entry a declared Region entry
 */
export const isTreePath = (entry: string) => splitRegionEntry(entry).path.split("/").every((segment) => !(segment === "." || segment === ".."));

/** The `key:` before a path. A key is a repository's name, which may hold dots: `a11ign.github.io:src/`. */
const REGION_KEY_PREFIX = /^([a-z0-9][a-z0-9.-]*):(?=[^:]*[/.])/;

/** A Region path token, keyed or bare: the shape `unrecognisedRegionPaths` reads, plus the `key:` prefix it cannot see (#855). */
const REGION_PATH_TOKEN = /(?:^|[\s`"'(])((?:[a-z0-9][a-z0-9.-]*:)?[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+)/g;

/**
 * Every path token of the body's `## Region` section as written, with its `key:` prefix kept: `unrecognisedRegionPaths` and `declaredRegionFiles` cannot see a keyed token, since a whitespace, backtick, quote or paren must precede the path.
 * @param body the row's body
 * @returns `[]` when the body has no Region section; split each with {@link splitRegionEntry}
 */
export function regionPathTokens(body: string): string[] {
  const { entries, rest } = quotedSection(extractRegionSection(body) ?? "");
  return [...rest.matchAll(REGION_PATH_TOKEN).map((match) => match[1]), ...entries];
}

/**
 * A Region entry as `{ key, path }`: `key` is the declared repository key the entry is prefixed with, and `""` for a bare path, which belongs to the project's first repository. PURE, and the one place the prefix is read.
 * @param entry a Region entry as written
 * @returns the entry split into its key and its path
 */
export function splitRegionEntry(entry: string): RegionEntry {
  const key = REGION_KEY_PREFIX.exec(entry)?.[1];
  return key === undefined ? { key: "", path: entry } : { key, path: entry.slice(key.length + 1) };
}

/**
 * #2617: does this Region entry cover `file` of the repository whose key is `repoKey`? The entry's own key must be that repository's
 * -- `nvda-worker:src/x.ts` covers nothing in the first repository even when a file there has the same path -- and then it is
 * {@link regionCovers}, so the directory rule is not stated twice.
 * @param entry the Region entry
 * @param repositoryKey the key of the repository the file is in
 * @param file a repo-relative file of that repository
 */
export function regionCoversIn(entry: string, repositoryKey: string, file: string) {
  const { key, path } = splitRegionEntry(entry);
  return key === repositoryKey && regionCovers(path, file);
}

/**
 * #941: does a declared Region entry cover this repo-relative file? A directory entry (`docs/`) covers
 * everything under it and nothing that merely shares its spelling (`docsite/`); a file entry covers itself.
 * The ONE answer, so the overlap rule and the lane derivation cannot read a prefix two ways.
 * @param entry a declared Region entry
 * @param file a repo-relative file
 */
export function regionCovers(entry: string, file: string) {
  return entry.endsWith("/") ? file.startsWith(entry) : entry === file;
}
