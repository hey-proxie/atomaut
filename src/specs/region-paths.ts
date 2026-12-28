// @ts-check
/**
 * A leaf on purpose: importing it from `row-reachability.ts` would pull that file's package specifier (`@a11ign/screenreader-fleet/cli-flags`) into `row-claim.ts`'s pre-install import graph, which `pre-install-import-graph.test.ts` checks.
 * `row-claim/file-overlap-rule.ts` and `row-reachability.ts` both read Regions through this module, so a row's Region means the same files to both tools.
 * Every git call here runs with `sandboxGitEnvironment`: an inherited `GIT_DIR` would make this module list another repository's root files as ours.
 */
import { execFileSync } from "node:child_process";

import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { quotedSection } from "../region-paths/quoted-paths.ts";
import { recordedListing } from "../region-paths/recorded-listings.ts";
import { BARE_ROOT_ITEM, DIRECTORY_ITEM, FENCE_LINE, FENCED_PATH_ITEM, ROOT_FILE_CANDIDATE } from "../region-paths/region-declaration-shapes.ts";
import { affirmedItems, regionItems, shapedPaths, shortFolders } from "../region-paths/region-items.ts";
import { defaultTree, rootFilesOnMain } from "../region-paths/root-file-reading.ts";
import type { TreeRoot } from "../region-paths/tree-root.types.ts";
import type {
  CountUnder, DeclaredRegionOptions, DirectoryReservation, EntryTest, ExclusionState, ExclusionStep, LabeledLineAt, LabelPatterns, LineAt, RegionEntry, TopLevelWhere,
  TrackedListingReader, TrackedListingSeam, UnreadRegionItem,
} from "./region-paths.types.ts";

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

const REGION_HEADING = /^\s*#{1,6}\s*Region\s*:?\s*(.*)$/i;
const REGION_INLINE = /^\s*(?:\*\*|__)?Region:(?:\*\*|__)?\s*(.*)$/i;
const MARKDOWN_HEADING = /^\s*#{1,6}\s+\S/;

/**
 * A bold paragraph that says a path is NOT this row's must not declare it: the Region runs to the next heading, so the paragraph sits inside it, and its path would reach the lane label and the file-overlap rule.
 * The labels are a list somebody chose, never inferred, so trimming on them is safe; the unused spellings stay because the next author will not have read this list.
 */
const EXCLUSION_LABEL = /^\s*(?:\*\*|__)[^\n]*?(?<![A-Za-z0-9])(?:deliberately (?:not|out)\b|not in the region\b|not in scope\b|out of the region\b)/i;

/**
 * The raw text of a row's own declared `## Region` (or inline `Region:`) section, or `null` when
 * the body has no Region section at all. Deliberately returns text, not paths -- `declaredRegionFiles`
 * (below) runs `regionPathsFromBody` over exactly this substring, so a Region section and a whole body
 * are read by the identical path grammar and can never disagree about what counts as a path.
 * @param body the row's body
 */
export function extractRegionSection(body: string): string | null {
  const lines = body.split(/\r\n|\r|\n/);
  for (const [index, line] of lines.entries()) {
    const section = regionSectionOnLine({ lines, index, line });
    if (section !== null) return section;
  }
  return null;
}

function regionSectionOnLine({ lines, index, line }: LineAt): string | null {
  const heading = REGION_HEADING.exec(line);
  if (heading) {
    const inline = heading[1].trim();
    return inline.length > 0 ? inline : withoutExclusionParagraphs(linesUntilNextHeading(lines, index + 1)).join("\n");
  }
  const plain = REGION_INLINE.exec(line);
  return plain ? plain[1].trim() : null;
}

/**
 * `lines` minus every exclusion paragraph -- label line and continuations, up to the first blank line or
 * fence -- outside a code fence. A blank line ends it: a Region's paragraphs are blank-line separated, and
 * a path on the far side of one is the row's own. Lines inside a fence are never trimmed, so a fenced path
 * beneath an exclusion label still declares.
 * @param lines @returns {string[]}
 */
function withoutExclusionParagraphs(lines: string[]): string[] {
  let state: ExclusionState = { inFence: false, inExclusion: false };
  return lines.filter((line) => {
    const step = nextExclusionState(state, line);
    state = step.state;
    return step.keep;
  });
}

function nextExclusionState(previous: ExclusionState, line: string): ExclusionStep {
  if (FENCE_LINE.test(line)) return { state: { inFence: !previous.inFence, inExclusion: false }, keep: true };
  if (previous.inFence) return { state: previous, keep: true };
  if (line.trim() === "") return { state: { inFence: false, inExclusion: false }, keep: true };
  const inExclusion = previous.inExclusion || EXCLUSION_LABEL.test(line);
  return { state: { inFence: false, inExclusion }, keep: !inExclusion };
}

/**
 * Every line after `startIndex`, up to (not including) the next markdown heading or the end.
 * @param lines the row's body, split into lines
 * @param startIndex the first line to keep
 */
function linesUntilNextHeading(lines: string[], startIndex: number): string[] {
  const rest = [];
  for (const later of lines.slice(startIndex)) {
    if (MARKDOWN_HEADING.test(later)) break;
    rest.push(later);
  }
  return rest;
}

/**
 * #2177: THE ONE SPELLING OF "THIS ROW HAS NO FILES, ON PURPOSE", read by the filer AND the claimer.
 *
 * #989's own words, so the clock, the filer and `row-reachability` name one category rather than three
 * spellings. It lived as a private `const` in `row-file.ts`, so the filer demanded the sentence and the
 * claimer never heard of it and told a correctly declared row to add paths it does not have. It sits
 * beside `extractRegionSection` because that is what scopes it: a regex of its own over the whole body
 * disagreed with the shared extractor both ways (the inline `Region:` form, and a `###` sub-heading that
 * ends the section everywhere else).
 */
export const NOT_A_COMMIT = /its deliverable is not a commit/i;

/**
 * Did this row's `## Region` section say its deliverable is not a commit? Scoped to the section, never
 * the body: the phrase appears in prose on rows that DO change files, and a declaration that can be made
 * by accident elsewhere is the easy path past the check that demands it.
 * @param body the row's body
 */
export function declaresNoCommit(body: string): boolean {
  const section = extractRegionSection(body);
  return section !== null && NOT_A_COMMIT.test(section);
}

/**
 * `.` and `..` name no directory in the tree: `../x/` is outside it and `../` is all of it.
 * @param entry a declared Region entry
 */
const isTreePath = (entry: string) => splitRegionEntry(entry).path.split("/").every((segment) => !(segment === "." || segment === ".."));
const REGION_KEY_PREFIX = /^([a-z0-9][a-z0-9-]*):(?=[^:]*[/.])/;

/** A Region path token, keyed or bare: the shape `unrecognisedRegionPaths` reads, plus the `key:` prefix it cannot see (#855). */
const REGION_PATH_TOKEN = /(?:^|[\s`"'(])((?:[a-z0-9][a-z0-9-]*:)?[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+)/g;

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

/**
 * #707: does `body` state a non-empty value for `fieldName` -- naming the field itself is not enough, the
 * "I checked" shape #603's owned-path sign-off already refuses by name. `null`/empty-after-trim text (a
 * heading with nothing under it before the next one) reads as absent, not present-but-blank.
 * @param body @param {string} fieldName
 * @returns
 */
export function hasTemplateField(body: string, fieldName: string): boolean {
  const section = extractLabeledSection(body, fieldName);
  return section !== null && section.trim().length > 0;
}

/**
 * The raw text of a row's own section for ANY of the three required template fields -- Region,
 * Acceptance, or Open-check -- or `null` when the body has none. The same heading/inline shape as
 * `extractRegionSection` above (`## <Field>`, any heading level, optional trailing colon and inline text,
 * OR a bare `Field:` / `**Field:**` line), generalised to a field name so a third and fourth copy of the
 * identical regex pair do not drift from each other or from Region's. `extractRegionSection` itself is
 * left untouched rather than rewritten to call this: its tests pin its exact behaviour, and the risk of a regression there outweighs the small duplication.
 * The value is taken only after a colon, so a heading's descriptive suffix is not mistaken for its value.
 * @param body the row's body
 * @param fieldName the exact label as it appears in a heading or an inline colon line, e.g. "Acceptance" or "Open-check"; matched case-insensitively, word-bounded
 */
export function extractLabeledSection(body: string, fieldName: string): string | null {
  const { heading, inline } = labelPatterns(fieldName);
  const lines = body.split(/\r\n|\r|\n/);
  for (const [index, line] of lines.entries()) {
    const section = labeledSectionOnLine({ lines, index, line, heading, inline });
    if (section !== null) return section;
  }
  return null;
}

function labelPatterns(fieldName: string): LabelPatterns {
  const escaped = RegExp.escape(fieldName);
  const heading = new RegExp(String.raw`^\s*#{1,6}\s*${escaped}\b(?::\s*(.*))?.*$`, "i");
  const inline = new RegExp(String.raw`^\s*(?:\*\*|__)?${escaped}:(?:\*\*|__)?\s*(.*)$`, "i");
  return { heading, inline };
}

function labeledSectionOnLine({ lines, index, line, heading, inline }: LabeledLineAt): string | null {
  const headingMatch = heading.exec(line);
  if (headingMatch) {
    const trailingInline = (headingMatch[1] ?? "").trim();
    return trailingInline.length > 0 ? trailingInline : linesUntilNextHeading(lines, index + 1).join("\n").trim();
  }
  const inlineMatch = inline.exec(line);
  return inlineMatch ? inlineMatch[1].trim() : null;
}
