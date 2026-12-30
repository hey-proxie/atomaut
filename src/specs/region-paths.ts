// @ts-check
/**
 * A leaf on purpose: importing it from `row-reachability.ts` would pull that file's package specifier (`@a11ign/screenreader-fleet/cli-flags`) into `row-claim.ts`'s pre-install import graph, which `pre-install-import-graph.test.ts` checks.
 * `row-claim/overlap/file-overlap-rule.ts` and `row-reachability.ts` both read Regions through this module, so a row's Region means the same files to both tools.
 * Here: which files a Region declares, what in it was not declared, and the tree's folders that a path in prose starts with. The section, the labelled fields and
 * what one entry covers are read in `../region-paths/` (`region-section.ts`, `labeled-section.ts`, `region-entries.ts`).
 * Every git call here runs with `sandboxGitEnvironment`: an inherited `GIT_DIR` would make this module list another repository's root files as ours.
 */
import { execFileSync } from "node:child_process";

import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { quotedSection } from "../region-paths/quoted-paths.ts";
import { recordedListing } from "../region-paths/recorded-listings.ts";
import { BARE_ROOT_ITEM, DIRECTORY_ITEM, FENCE_LINE, FENCED_PATH_ITEM, ROOT_FILE_CANDIDATE } from "../region-paths/region-declaration-shapes.ts";
import { isTreePath, splitRegionEntry } from "../region-paths/region-entries.ts";
import { affirmedItems, regionItems, shapedPaths, shortFolders } from "../region-paths/region-items.ts";
import { extractRegionSection } from "../region-paths/region-section.ts";
import { defaultTree, rootFilesOnMain } from "../region-paths/root-file-reading.ts";
import type { TreeRoot } from "../region-paths/tree-root.types.ts";
import type { CountUnder, DeclaredRegionOptions, DirectoryReservation, EntryTest, TopLevelWhere, TrackedListingReader, TrackedListingSeam, UnreadRegionItem } from "./region-paths.types.ts";

export { rootFilesOnMain } from "../region-paths/root-file-reading.ts";

const topLevelCache: Map<string, string[]> = new Map();

/**
 * #1186: DIRECTORY ENTRIES IN A REGION, AND HOW MANY FILES EACH ONE RESERVES.
 *
 * A `/`-terminated entry is a DECLARATION OF EVERY FILE BENEATH IT -- `regionCovers` has a directory
 * branch and B4 uses it (`file-overlap-rule.ts:56`, per #941, deliberately). So `packages/` in a Region
 * refuses any row whose PR touches anything under `packages/` for as long as that row is open.
 *
 * **That is not a no-op, it is a blanket reservation, and it reads as a small Region.** A one-line Region
 * that reserves a thousand files looks exactly like one that reserves one -- which is why the COUNT is the
 * message rather than the fact: the author's error is not knowing the scope they claimed, and telling them
 * it is a directory tells them nothing they did not type.
 *
 * The row was filed with the cause inverted -- that a directory claims NOTHING -- because the instrument
 * was `region.includes(f)`, plain string equality, standing in for `regionCovers`. Both readings produce
 * the same `declaredRegionFiles` output, so nothing about that output could have separated them.
 *
 * THIS DOES NOT CHANGE B4. `file-overlap-rule.ts` is correct and is out of this row's Region; the fix is
 * at declaration time, where #1158 put the surfacing of a path the parser cannot place.
 *
 * @param body a row body
 * @param [countUnder] how many tracked files sit under a prefix
 * @returns
 */
export function directoryReservations(body: string, countUnder: CountUnder = trackedFilesUnder): DirectoryReservation[] {
  return (declaredRegionFiles(body) ?? [])
    .filter((entry) => entry.endsWith("/") && splitRegionEntry(entry).key === "")    .map((entry) => ({ entry, files: countUnder(entry) }));
}

/**
 * #1193: A DIRECTORY DECLARED WITHOUT ITS TRAILING SLASH RESERVES NOTHING, AND NOTHING SAYS SO.
 *
 * `directoryReservations` keys on the slash, because that is what `regionCovers` keys on -- so
 * `packages/lab/src/training` is declared, reserves NOTHING, and is not reported stray either, since
 * `declaredRegionFiles` did take it. **Both guards are satisfied and the author reserved nothing.**
 *
 * It is the spelling an author reaches by FOLLOWING THE OTHER WARNING. Before #1193 the stray check
 * reported the slash-less form of every declared directory; the obvious way to satisfy *"declares
 * NOTHING: packages/lab"* is to drop the slash, which lands on the one cell with no witness at all.
 * A refusal that is followable and wrong to follow is worse than one that is merely unclear.
 *
 * Not folded into `unrecognisedRegionPaths`: that answers "nothing took this", and something did.
 * The two failures are different and a caller may want one without the other.
 *
 * @param body a row body
 * @param [isDirectory] does this entry name a tracked directory
 * @returns declared entries that name a directory but do not end in `/`
 */
export function slashlessDirectoryEntries(body: string, isDirectory: EntryTest = isTrackedDirectoryEntry): string[] {
  return (declaredRegionFiles(body) ?? []).filter((entry) => !entry.endsWith("/") && splitRegionEntry(entry).key === "" && isDirectory(entry));
}

/**
 * Does `entry` name a tracked DIRECTORY rather than a file? Asked as "are there tracked files beneath
 * it", so a path that is itself a tracked file answers false -- `packages/agent-org/src/row-file.ts/` holds nothing.
 * @param entry @returns {boolean}
 */
function isTrackedDirectoryEntry(entry: string): boolean {
  return trackedFilesUnder(`${entry}/`) > 0;
}

/**
 * How many tracked files sit under `prefix`. Injected in tests so the count is not a corpus read.
 * @param prefix @returns {number}
 */
function trackedFilesUnder(prefix: string): number {
  try {
    const out = recordedListing(process.cwd(), ["ls-files", "--", prefix]) ?? execFileSync("git", ["ls-files", "--", prefix],
      { encoding: "utf8", env: sandboxGitEnvironment() });
    return out.split("\n").filter(Boolean).length;
  } catch {
    return 0;
  }
}

/**
 * Something in the Region that LOOKS like a repo path and that nothing declared.
 *
 * #1158 clause 3, and the clause that matters: **the failure mode is silence.** A Region that declares
 * less than it says must say so -- the author reads their own path back out of the body and believes it
 * is declared, and nothing in the tooling disagrees with them.
 *
 * Deliberately separate from the derivation above, so the two fail independently: deriving the prefixes
 * fixes every directory that EXISTS, and this catches the rest -- a typo, a path in a repo that is not
 * this one, a file moved since the row was filed. The shape cannot capture a trailing slash, so
 * `packages/lab/` is read back as `packages/lab`, and that token is checked against the declared directory too.
 * @param body a row body
 * @returns path-shaped tokens in the Region that `declaredRegionFiles` did not take
 */
export function unrecognisedRegionPaths(body: string): string[] {
  const section = extractRegionSection(body);
  if (section === null) return [];
  const declared = new Set(declaredRegionFiles(body));
  return new Set(shapedPaths(quotedSection(section).rest).filter((token) => !isCoveredByDeclaration(token, declared))).values().toArray();
}

/**
 * HEY-393: the Region's items that hold a path the reader did not take, so a miss can say which words were not read.
 * @param body a body with a Region
 * @param [root] the tree's root, as {@link declaredRegionFiles} takes it
 * @returns `[]` when the body has no Region section
 */
export function unreadRegionItems(body: string, root: Partial<TreeRoot> = {}): UnreadRegionItem[] {
  const section = extractRegionSection(body);
  if (section === null) return [];
  const declared = new Set(declaredRegionFiles(body, root));
  return regionItems(quotedSection(section).rest)
    .map(({ words, negated }) => ({ words, negated, paths: new Set([...shapedPaths(words), ...shortFolders(words)].filter((path) => isTreePath(path) && !isCoveredByDeclaration(path, declared))).values().toArray() }))
    .filter((item) => item.paths.length > 0);
}

function isCoveredByDeclaration(token: string, declared: Set<string>): boolean {
  if (declared.has(token) || declared.has(`${token}/`)) return true;
  return declared.values().some((d) => d.endsWith("/") && token.startsWith(d));
}

export type { RootFileReading } from "../region-paths/root-file-reading.types.ts";

/**
 * #710: the paths a row's OWN `## Region` section declares it will touch -- NOT every path its prose
 * mentions anywhere (that question is `regionPathsFromBody`'s, unchanged, and still what
 * `row-reachability.ts`'s STARTABLE check wants). A row citing a file as a worked example, a fixture, or
 * something someone else's PR already touches is not declaring intent to change it, and
 * `fileOverlapReason` needs exactly that narrower question. `null` when the body has no Region section at
 * all -- CANNOT_ASK, distinct from `[]` (a Region section that names no source path).
 *
 * #941: a standalone directory item is declared as that PREFIX (`packages/control/ansible/`), after the
 * files -- see `DIRECTORY_ITEM` and `regionCovers`. It used to vanish, so a Region of only directories
 * declared the empty set and overlap-checked as touching nothing.
 *
 * #975: so is a ROOT-LEVEL file the tree has (`package.json`) -- see `ROOT_FILE_CANDIDATE`.
 *
 * #999: and so is a standalone path on a line inside a FENCED block, extension or no extension -- see
 * `FENCED_PATH_ITEM`. That is how `scripts/git-hooks/pre-push` declares; prose still needs an extension.
 * #2707: and so is a bare root-level file with neither a dot nor a slash (`CODEOWNERS`, `LICENSE`), fenced
 * or not -- see `BARE_ROOT_ITEM`, anchored to `known` the same way `ROOT_FILE_CANDIDATE` is.
 * @param body the string
 * @param [options] the root of the tree the paths are of: a pull request's own (HEY-393). Each half defaults to the project's, and a test
 *   passes its own so the rule can be checked without the repository it runs in
 * @param options.rootFiles the files at the root, read from `origin/main` only for a body with a Region section
 * @param options.rootDirs the folders at the root, which a file named in prose lies under
 * @param options.readRootFiles how the root's files are read when `rootFiles` names none
 */
export function declaredRegionFiles(body: string, { rootFiles, rootDirs: rootDirectories, readRootFiles = () => rootFilesOnMain().files }: DeclaredRegionOptions = {}): string[] | null {
  const whole = extractRegionSection(body);
  if (whole === null) return null;
  const { entries, rest: section } = quotedSection(whole);
  const known = rootFiles ?? readRootFiles();
  const roots = section.matchAll(ROOT_FILE_CANDIDATE).map((m) => m[1]).filter((name) => known.has(name)).toArray();
  const directories = standaloneDirectoryEntries(section);
  const bareRoots = bareRootEntries(section, known);
  return new Set([...regionPathsFromBody(section, rootDirectories), ...directories, ...roots, ...bareRoots, ...fencedPaths(section), ...entries]).values().toArray();
}

function standaloneDirectoryEntries(section: string): string[] {
  return affirmedItems(section)
    .map((item) => DIRECTORY_ITEM.exec(item)?.[1])
    .filter((path) => path !== undefined)
    .filter(isTreePath);
}

function bareRootEntries(section: string, known: Set<string>): string[] {
  return section.split(/\r\n|\r|\n/)
    .map((line) => BARE_ROOT_ITEM.exec(line.trim())?.[1])
    .filter((name) => name !== undefined)
    .filter((name) => known.has(name));
}
/**
 * Every path declared by a line inside a fenced block of `section`. Lines outside a fence are left to the
 * prose grammar, which is the point of the split.
 * @param section @returns {string[]}
 */
function fencedPaths(section: string): string[] {
  const out = [];
  for (const line of linesInsideFences(section)) {
    const path = FENCED_PATH_ITEM.exec(line.trim())?.[1];
    if (path !== undefined && isTreePath(path)) out.push(path);
  }
  return out;
}

function linesInsideFences(section: string): string[] {
  const inside: string[] = [];
  let isInFence = false;
  for (const line of section.split(/\r\n|\r|\n/)) {
    if (FENCE_LINE.test(line)) {
      isInFence = !isInFence;
    } else if (isInFence) {
      inside.push(line);
    }
  }
  return inside;
}

/**
 * Every repo-relative path named anywhere in an issue's body text, deduplicated. A global-flag regex is safe here because `matchAll` does not mutate its `lastIndex`.
 * @param body the issue's body text
 * @param [rootDirectories] the root folders of the tree the paths are of; the project's by default
 * @returns every repo-relative path named in it, deduplicated
 */
export function regionPathsFromBody(body: string, rootDirectories?: readonly string[]): string[] {
  return new Set(body.matchAll(pathInProse(rootDirectories)).map((m) => m[1])).values().toArray();
}

/**
 * Repo-relative source paths named anywhere in a row's prose — its Region, and whatever else it cites.
 *
 * #2233: THE EXTENSION IS READ WHOLE OR NOT AT ALL. It used to end `\.[A-Za-z]{2,4}` with nothing after
 * it, so a longer extension matched its first four letters and stopped: `corpus.jsonl` declared
 * `corpus.json`, `x.service` declared `x.serv`, `x.timer` declared `x.time`. The last two name nothing
 * and were inert; **`corpus.json` is a name that can exist**, so a row naming one file reserved, and
 * reported in the merge-blocking `ownedPaths`, its neighbour.
 *
 * Both halves of the fix are needed and neither is the other: the run is now any letters-and-digits
 * length (so `.service`, `.timer` and `.jsonl` declare as written), and the lookahead refuses to stop
 * partway through one (so an extension nobody imagined still cannot become a different file). The
 * lookahead is what carries the property *"never the wrong file"*; the longer run only decides how many
 * real names get declared instead of nothing. A path starts with one of `rootDirs`, the tree's folders.
 * @param rootDirectories the top-level folders a declared path starts with; the project's by default
 */
export function pathInProse(rootDirectories: readonly string[] = trackedTopLevelDirectories()) {
  const alts = rootDirectories.map((d) => RegExp.escape(d)).join("|") || "(?!)";
  return new RegExp(`(?:^|[\\s\`"'(])((?:${alts})\\/[A-Za-z0-9/_.-]+\\.[A-Za-z][A-Za-z0-9]+(?![A-Za-z0-9_]))`, "g");
}

const gitTrackedListing = (checkout: string): string => recordedListing(checkout, ["ls-files"]) ?? execFileSync("git", ["ls-files"], { encoding: "utf8", cwd: checkout, env: sandboxGitEnvironment() });
const listingSeam: TrackedListingSeam = { read: gitTrackedListing };

/**
 * A test's stand-in for the one `git ls-files` behind {@link trackedTopLevelDirectories}, so a unit test starts no program. What was read before is forgotten.
 * @param list what `git ls-files` would print in `checkout`; it throws where git would fail
 */
export function standInTrackedListing(list: TrackedListingReader): void {
  listingSeam.read = list;
  topLevelCache.clear();
}

/**
 * The repository's own top-level directories, from git rather than from a list.
 *
 * #1158: `PATH_IN_PROSE` carried `packages|scripts|docs|\.github` as literals, so a Region naming
 * `.claude/rules/agent-practices.md` **inline** declared NOTHING while the same path **fenced** declared
 * normally -- two spellings of one intent, disagreeing in silence. `row-file` accepted the row, the author
 * saw their path in the body, and B4 reserved nothing.
 *
 * **Adding `.claude` to the list would fix today and rebuild the trap for the next directory**, which is
 * exactly what happened between #975 and this. So the list is derived: a directory exists in this repo or
 * it does not, and that question has an answer git can give.
 *
 * **`git` runs in `checkout`, the PROJECT's (`HOME_CHECKOUT`), whatever directory the process works in (#3366).** With no `cwd` this
 * listed the directories of whichever repository the tick was standing in -- the TOOL's (`src`, `host`, `docs`) -- so a Region path such as
 * `packages/...` was silently not recognised as a path (found by the census of #3363, `git-reads-name-their-checkout.test.ts`).
 *
 * Memoised per checkout on first use -- one `ls-files` per process and repository, and this module is imported by a dozen test files.
 * @param [where] the repository whose top-level directories are wanted; the project's by default
 * @param where.checkout **`git` runs in `checkout`, the PROJECT's (`HOME_CHECKOUT`), whatever directory the process works in (#3366).** With no `cwd` this listed the directories of whichever repository the tick was standing in -- the TOOL's (`src`, `host`, `docs`) -- so a Region path such as `packages/...` was silently not recognised as a path (found by the census of #3363, `git-reads-name-their-checkout.test.ts`).
 * @returns
 */
export function trackedTopLevelDirectories({ checkout = defaultTree() }: TopLevelWhere = {}): string[] {
  const known = topLevelCache.get(checkout);
  if (known) return known;
  const out = listingSeam.read(checkout);
  const sorted = topLevelDirectoriesOf(out);
  topLevelCache.set(checkout, sorted);
  return sorted;
}

function topLevelDirectoriesOf(listing: string): string[] {
  const directories = new Set<string>();
  for (const line of listing.split("\n")) {
    const slash = line.indexOf("/");
    if (slash > 0) directories.add(line.slice(0, slash));
  }
  return [...directories].toSorted(compareCodeUnits);
}
