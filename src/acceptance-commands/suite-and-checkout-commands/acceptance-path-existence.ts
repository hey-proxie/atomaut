/**
 * The Acceptance refusal for a command that names a file which neither exists nor is declared in the row's Region, with the wording of that refusal.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename } from "node:path";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { regionCovers } from "../../region-paths/region-entries.ts";
import { declaredRegionFiles } from "../../specs/region-paths.ts";
import type { AbsentPath, PathDependencies, PathExists, PathsReasonDependencies, RegionPathDependencies, TrackedFilesMemo, UnresolvedPath } from "./acceptance-path-existence.types.ts";
import { acceptancePathTokens } from "./acceptance-path-tokens.ts";
import type { PathTokenOptions } from "./acceptance-path-tokens.types.ts";
import { primaryCheckoutCdReason, tsxAcceptanceReason } from "./checkout-tsx-and-token-refusals.ts";
import { extractAcceptanceSection } from "./pr-body-section-reading.ts";

const trackedFilesMemo: TrackedFilesMemo = {};

/**
 * Matches `New-file: <path>` on a line of its own. Global, because a row may create several files; the path
 * is the first token, so a reason may follow it.
 */
const NEW_FILE_PATTERN = /^[^\S\r\n]*(?:\*\*|__)?New-file:[^\S\r\n]*(?:\*\*|__)?[^\S\r\n]*`?([^\s`]+)`?[^\r\n]*$/gim;

/**
 * The refusal `row-file` prints, or `null` when every path resolves. NAMES THE PATH AND BOTH WAYS OUT:
 * #741's ruling is that a refusal stating no way forward is not a refusal a filer can follow, and here
 * there are exactly two, because the rule itself has exactly two arms -- for the Region-vouched shape
 * (#2192) they are the same two arms with different wording, so each half names both.
 * @param body the row body whose Acceptance section is read
 * @param tool the CLI to name in the refusal
 * @param [dependencies] the seams the refusals read: the checkouts and the tree's files
 * @param dependencies.exists whether a path exists on disk; `existsSync` by default
 * @param dependencies.trackedDirs the tree's top-level directories; read from the repository when absent
 * @param dependencies.regionEntries the row's `## Region` entries; read from the body when absent
 * @param dependencies.trackedFiles the tree's tracked paths; read from `git ls-files` when absent
 * @param dependencies.primaryCheckout #4322's, see `primaryCheckoutCdReason`
 * @param dependencies.builtInCheckout #852's built-in checkout, left out when there is none or it cannot be told
 */
export function acceptancePathsReason(body: string, tool: string, dependencies: PathsReasonDependencies = {}): string | null {
  const primary = primaryCheckoutCdReason(body, tool, dependencies);
  if (primary) return primary;
  const tsx = tsxAcceptanceReason(body, tool);
  if (tsx) return tsx;
  return unresolvedPathsReason(body, tool, dependencies);
}

function unresolvedPathsReason(body: string, tool: string, dependencies: PathDependencies): string | null {
  const unresolved = unresolvedAcceptancePaths(body, dependencies);
  if (unresolved.length === 0) return null;
  const halves = [
    absentPathsRefusal(unresolved.filter((hit) => !hit.twins), tool),
    vouchedPathsRefusal(unresolved.filter((hit) => hit.twins), tool),
  ];
  return halves.filter(Boolean).join("\n");
}

/**
 * EVERY PATH A ROW'S ACCEPTANCE NAMES THAT NEITHER EXISTS ON DISK NOR IS DECLARED IN ITS OWN `## Region`
 * -- #1943, and the Region half is what makes this a guard rather than a wall -- PLUS THE ONES THE REGION
 * EXCUSES ON THE STRENGTH OF A COPY, #2192.
 *
 * A row legitimately names files it will CREATE; that is most rows. What separates those from a typo is
 * already this repository's own discipline, so this asks it rather than inventing a second one: a file
 * the row will write is declared in the Region, where B4 reserves it and the lane labels can see it. A
 * stale name is in neither place. Measured 2026-09-22 over the 28 open rows carrying an Acceptance
 * section, this refuses ONE (#20, `board-summary-origin.test.ts`, against the real
 * `board-summary-check.test.ts`) -- a guard, not a wall.
 *
 * #2192: A FILER WRITES THE PATH ONCE AND COPIES IT INTO BOTH SECTIONS, so a wrong path is vouched for by
 * its own copy and the Region arm above is silent on the one shape a filer cannot see in their own body
 * (#2068 named `packages/agent-org/src/acceptance-commands.test.ts`, which never existed, twice). What
 * gives it away is the BASENAME: it is very nearly unique in this tree, so an absent, Region-excused path
 * whose basename a tracked file already bears elsewhere is most likely the right file in the wrong
 * directory. Such a path is returned WITH `twins`, the tracked files it may have meant. A row really
 * creating a second file of that name says so with a `New-file: <path>` line (`declaredNewFiles`).
 * Ambiguity is not guessed at: every tracked file with the basename is listed.
 *
 * THE REGION IS READ ONLY WHEN SOMETHING IS ABSENT, and that ordering is deliberate rather than an
 * optimisation: `declaredRegionFiles` spawns git for the tree's root files, and the overwhelmingly common
 * case (every path exists) must not pay for it or depend on it. The tracked-file list is read on the same
 * terms, only for a path the Region excused.
 *
 * @param body the row body whose Acceptance section is read
 * @param dependencies the seams the lookups read, each read from the repository when absent
 * @param dependencies.exists whether a path exists on disk; `existsSync` by default
 * @param dependencies.trackedDirs the tree's top-level directories
 * @param dependencies.regionEntries the row's `## Region` entries
 * @param dependencies.trackedFiles the tree's tracked paths, which a test passes so the twin lookup can be checked
 *   without the repository it runs in
 * @returns each absent path with the command that
 *   named it, and `twins` when it is absent only in the sense that a same-named file lives elsewhere
 */
export function unresolvedAcceptancePaths(body: string, dependencies: PathDependencies = {}): UnresolvedPath[] {
  const { exists = existsSync, trackedDirs } = dependencies;
  const section = extractAcceptanceSection(body);
  if (section.kind !== "commands") return [];
  const absent = absentAcceptancePaths(section.commands, exists, trackedDirs);
  if (absent.length === 0) return [];
  return regionExcusedPaths(absent, body, dependencies);
}

function absentAcceptancePaths(commands: string[], exists: PathExists, trackedDirectories: string[] | undefined): AbsentPath[] {
  const options: PathTokenOptions = trackedDirectories ? { trackedDirs: trackedDirectories } : {};
  const tokens = commands.flatMap((command) => acceptancePathTokens(command, options).map((path) => ({ path, command })));
  const absent: AbsentPath[] = [];
  for (const { path, command } of tokens) {
    if (!exists(path) && absent.every((seen) => seen.path !== path)) absent.push({ path, command });
  }
  return absent;
}

function regionExcusedPaths(absent: AbsentPath[], body: string, dependencies: RegionPathDependencies): UnresolvedPath[] {
  const region = dependencies.regionEntries ?? declaredRegionFiles(body) ?? [];
  const declaredNew = declaredNewFiles(body);
  const verdictOf = (hit: AbsentPath): UnresolvedPath | null => {
    if (region.every((entry) => !regionCovers(entry, hit.path))) return hit;
    if (declaredNew.includes(hit.path)) return null;
    const twins = trackedTwinsOf(hit.path, dependencies.trackedFiles ?? trackedFiles());
    return twins.length > 0 ? { ...hit, twins } : null;
  };
  return absent.map(verdictOf).filter((verdict): verdict is UnresolvedPath => verdict !== null);
}

/**
 * THE PATHS A ROW SAYS IT WILL CREATE ON PURPOSE, though a tracked file already bears the basename (#2192).
 * The genuine case is real -- 5 of 642 tracked `*.test.ts` basenames occur more than once -- and a check
 * with no way through it would be a wall, the shape #741 ruled against.
 *
 * @param body the row body whose `New-file:` lines are read
 */
export function declaredNewFiles(body: string): string[] {
  return body.matchAll(NEW_FILE_PATTERN).map((match) => match[1]).toArray();
}

/**
 * Tracked files OTHER than `path` that bear its basename -- the BASENAME and not the directory, because
 * the directory is exactly what a filer misremembers. Sorted, so the refusal is stable.
 *
 * @param path the repo-relative path that is absent
 * @param tracked the tree's tracked paths to search
 */
function trackedTwinsOf(path: string, tracked: string[]) {
  const name = basename(path);
  return tracked.filter((file) => file !== path && basename(file) === name).toSorted(compareCodeUnits);
}

/**
 * Reads `git ls-files` once per process, and only for a path the Region excused, so the common case never spawns git.
 */
function trackedFiles(): string[] {
  trackedFilesMemo.files ??= execFileSync("git", ["ls-files"], { encoding: "utf8", env: sandboxGitEnvironment() })
    .split("\n").filter(Boolean);
  return trackedFilesMemo.files;
}

function absentPathsRefusal(absent: AbsentPath[], tool: string) {
  if (absent.length === 0) return null;
  const named = absent.map(({ path, command }) => `\`${path}\` (named by \`${command}\`)`).join("; ");
  return absentPathsMessage(tool, absent.length, named);
}

function absentPathsMessage(tool: string, count: number, named: string): string {
  return `${tool}: REFUSING -- the Acceptance names ${count} path(s) that neither exist in `
    + `this checkout nor appear in this row's \`## Region\`: ${named}. There are two ways to satisfy `
    + "this and one of them is right: FIX THE SPELLING, if the file already exists under another name -- "
    + "or DECLARE IT IN THE `## Region`, if this row is going to create it, which is how a row reserves a "
    + "file it has not written yet and what B4 reads to keep two rows off it. `Acceptance:` has been "
    + "merge-blocking since 2026-09-17, so a command naming a path that is neither does not merge red, it "
    + "does not merge -- and by then the fix costs a rewrite by somebody with less context than you have "
    + "now. Globs, paths outside the tree's tracked top-level directories, and names with no file "
    + "extension are not checked here, so a path missing from this list was not confirmed to exist.";
}

function vouchedPathsRefusal(vouched: UnresolvedPath[], tool: string) {
  if (vouched.length === 0) return null;
  const named = vouched.map(({ path, command, twins = [] }) =>
    `\`${path}\` (named by \`${command}\`; a tracked file already has that name: `
    + `${twins.map((twin) => `\`${twin}\``).join(", ")})`).join("; ");
  return vouchedPathsMessage(tool, vouched.length, named);
}

function vouchedPathsMessage(tool: string, count: number, named: string): string {
  return `${tool}: REFUSING -- the Acceptance names ${count} path(s) that do not exist in this `
    + "checkout and are excused only by this row's own `## Region`, while a tracked file of the same name "
    + `lives elsewhere: ${named}. A path written once and copied into both sections is vouched for by its `
    + "own copy, so the Region cannot tell a file about to be created from a directory misremembered. "
    + "There are two ways to satisfy this and one of them is right: FIX THE SPELLING in BOTH sections, if "
    + "the tracked file named above is the one you meant -- or DECLARE THE INTENT with a `New-file: <path>` "
    + "line in the body, if this row really is creating a second file of that name, which is a real case "
    + "and stays allowed once said. Every tracked file with the name is listed rather than one picked.";
}
