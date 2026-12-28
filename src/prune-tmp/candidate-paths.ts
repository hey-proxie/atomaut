/**
 * The paths one run walks, by family, read from the names directly under the tmp root: the trees a killed run left, the review and scratchpad leftovers, the fixtures and the aged entries.
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";

import type { NameFilter } from "./candidate-paths.types.ts";
import { agedFamilyOf, DOOMED_PREFIX, familyOf, relativeUnder, SCRATCHPAD_ROOT, UUID } from "./family-names.ts";
import type { Family, PruneDependencies } from "./index.types.ts";

/**
 * Orders two strings by their code units, as the plain sort does.
 * @param a the first string
 * @param b the second string
 * @returns number
 */
const compareText = (a: string, b: string): number => (a < b ? -1 : (a > b ? 1 : 0));

/**
 * The paths one run walks, in the order it walks them: the trees a killed run left, then the families the options name.
 * @param temporaryRoot the directory to walk
 * @param topRead the directory's own entries, `null` when it could not be read
 * @param dependencies the run's options, for the families it covers and the user whose entries the aged family may remove
 * @returns string[]
 */
export function queueFor(temporaryRoot: string, topRead: import("node:fs").Dirent[] | null, dependencies: PruneDependencies): string[] {
  const { families, uid = process.getuid?.() } = dependencies;
  const isWanted = (family: Family["family"]) => families === undefined || families.includes(family);
  const isWantsAged = families?.includes("aged") === true && uid !== undefined;
  const top = topRead ?? [];
  return [...(isWanted("doomed") ? doomedPaths(temporaryRoot, top) : []),
    ...sweepablePaths(temporaryRoot, top).filter((path) => isWanted(familyOf(relativeUnder(path, temporaryRoot) ?? "").family)),
    ...(isWanted("fixture") ? fixturePaths(temporaryRoot, top) : []),
    ...(isWantsAged ? agedPaths(temporaryRoot, top) : [])];
}

/**
 * Every path in the two families this tool classifies, absolute. Anything else under `/tmp` is not walked, because this tool does not claim to know what `board.json` is for,
 * and a tool that cannot say what a file is for does not offer to remove it.
 *
 * @param temporaryRoot the directory to walk
 * @param top `tmpRoot`'s own entries when the caller already read them
 * @returns string[]
 */
export function sweepablePaths(temporaryRoot: string, top: import("node:fs").Dirent[] = topEntries(temporaryRoot) ?? []): string[] {
  const topNames = top.map((entry) => entry.name);
  const review = topNames.filter((name) => familyOf(name).family === "review").map((name) => join(temporaryRoot, name));
  const scratchRoot = join(temporaryRoot, SCRATCHPAD_ROOT);
  const scratchpads = childNames(scratchRoot).flatMap((project) =>
    childNames(join(scratchRoot, project))
      .filter((session) => UUID.test(session))
      .map((session) => join(scratchRoot, project, session)));
  return [...review, ...scratchpads].toSorted(compareText);
}

/**
 * The entries directly under `tmpRoot`, read ONCE per run: the three lists above and the `tmp-entries:` reading all come from this one
 * `readdir` of a directory that held 123,850 entries (#3846), so the count costs no second walk. `null` is a directory that could not be
 * read, which is not the same claim as an empty one.
 * @param temporaryRoot the directory to read
 * @returns import("node:fs").Dirent[] | null
 */
export function topEntries(temporaryRoot: string): import("node:fs").Dirent[] | null {
  try {
    return readdirSync(temporaryRoot, { withFileTypes: true });
  } catch {
    return null;
  }
}

/**
 * @param directory the directory to list
 * @returns string[]
 */
function childNames(directory: string): string[] {
  try {
    return readdirSync(directory);
  } catch {
    return [];
  }
}

/**
 * The fixture directories directly under `tmpRoot`: a DIRECTORY (a file or a symlink with a fixture's name is not what the fixtures make)
 * whose name carries one of `FIXTURE_PREFIXES`. Names only, one `readdir` and no `stat`, because this is called over a `/tmp` of 120,000
 * entries every minute and the age is read lazily, for as many as the run can use.
 * @param temporaryRoot the directory to walk
 * @param top its own entries, read from `tmpRoot` when omitted
 * @returns string[]
 */
export function fixturePaths(temporaryRoot: string, top: import("node:fs").Dirent[] = topEntries(temporaryRoot) ?? []): string[] {
  return directChildren(temporaryRoot, top, (name) => familyOf(name).family === "fixture");
}

/**
 * @param temporaryRoot the directory whose children are read
 * @param top its entries
 * @param isWanted whether an entry's name is one to keep
 * @returns string[]
 */
function directChildren(temporaryRoot: string, top: import("node:fs").Dirent[], isWanted: NameFilter): string[] {
  return top.filter((entry) => entry.isDirectory() && isWanted(entry.name)).map((entry) => join(temporaryRoot, entry.name)).toSorted(compareText);
}

/**
 * The entries directly under `tmpRoot` in the aged family (A11-348), names only: whether one is the agent's, and how old, is read lazily by {@link classifyEntry},
 * for as many as the run can use. Entries of any type, because a log or a body file is as much a leftover as a directory.
 * @param temporaryRoot the directory to walk
 * @param top its own entries, read from `tmpRoot` when omitted
 * @returns string[]
 */
export function agedPaths(temporaryRoot: string, top: import("node:fs").Dirent[] = topEntries(temporaryRoot) ?? []): string[] {
  return top.filter((entry) => agedFamilyOf(entry.name).family === "aged").map((entry) => join(temporaryRoot, entry.name)).toSorted(compareText);
}

/**
 * The trees an earlier run began removing and did not finish, which are the first thing the next run does.
 * @param temporaryRoot the directory whose children are read
 * @param top its entries, read from `tmpRoot` when omitted
 * @returns string[]
 */
export function doomedPaths(temporaryRoot: string, top: import("node:fs").Dirent[] = topEntries(temporaryRoot) ?? []): string[] {
  return directChildren(temporaryRoot, top, (name) => name.startsWith(DOOMED_PREFIX));
}
