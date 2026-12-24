/**
 * The paths one run walks, by family, read from the names directly under the tmp root: the trees a killed run left, the review and scratchpad leftovers, the fixtures and the aged entries.
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { agedFamilyOf, DOOMED_PREFIX, familyOf, relativeUnder, SCRATCHPAD_ROOT, UUID, type Family } from "./family-names.ts";
import type { PruneDeps } from "./run-options.ts";

/**
 * The paths one run walks, in the order it walks them: the trees a killed run left, then the families the options name.
 * @param tmpRoot the directory to walk
 * @param topRead the directory's own entries, `null` when it could not be read
 * @param deps the run's options, for the families it covers and the user whose entries the aged family may remove
 * @returns string[]
 */
export function queueFor(tmpRoot: string, topRead: import("node:fs").Dirent[] | null, deps: PruneDeps): string[] {
  const { families, uid = process.getuid?.() } = deps;
  const wanted = (family: Family["family"]) => families === undefined || families.includes(family);
  const wantsAged = families?.includes("aged") === true && uid !== undefined;
  const top = topRead ?? [];
  return [...(wanted("doomed") ? doomedPaths(tmpRoot, top) : []),
    ...sweepablePaths(tmpRoot, top).filter((path) => wanted(familyOf(relativeUnder(path, tmpRoot) ?? "").family)),
    ...(wanted("fixture") ? fixturePaths(tmpRoot, top) : []),
    ...(wantsAged ? agedPaths(tmpRoot, top) : [])];
}

/**
 * Every path in the two families this tool classifies, absolute. Anything else under `/tmp` is not walked, because this tool does not claim to know what `board.json` is for,
 * and a tool that cannot say what a file is for does not offer to remove it.
 *
 * @param tmpRoot the directory to walk
 * @param top `tmpRoot`'s own entries when the caller already read them
 * @returns string[]
 */
export function sweepablePaths(tmpRoot: string, top: import("node:fs").Dirent[] = topEntries(tmpRoot) ?? []): string[] {
  const topNames = top.map((entry) => entry.name);
  const review = topNames.filter((name) => familyOf(name).family === "review").map((name) => join(tmpRoot, name));
  const scratchRoot = join(tmpRoot, SCRATCHPAD_ROOT);
  const scratchpads = childNames(scratchRoot).flatMap((project) =>
    childNames(join(scratchRoot, project))
      .filter((session) => UUID.test(session))
      .map((session) => join(scratchRoot, project, session)));
  return [...review, ...scratchpads].sort();
}

/**
 * The entries directly under `tmpRoot`, read ONCE per run: the three lists above and the `tmp-entries:` reading all come from this one
 * `readdir` of a directory that held 123,850 entries (#3846), so the count costs no second walk. `null` is a directory that could not be
 * read, which is not the same claim as an empty one.
 * @param tmpRoot the directory to read
 * @returns import("node:fs").Dirent[] | null
 */
export function topEntries(tmpRoot: string): import("node:fs").Dirent[] | null {
  try {
    return readdirSync(tmpRoot, { withFileTypes: true });
  } catch {
    return null;
  }
}

/**
 * @param dir the directory to list
 * @returns string[]
 */
function childNames(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/**
 * The fixture directories directly under `tmpRoot`: a DIRECTORY (a file or a symlink with a fixture's name is not what the fixtures make)
 * whose name carries one of `FIXTURE_PREFIXES`. Names only, one `readdir` and no `stat`, because this is called over a `/tmp` of 120,000
 * entries every minute and the age is read lazily, for as many as the run can use.
 * @param tmpRoot the directory to walk
 * @param top its own entries, read from `tmpRoot` when omitted
 * @returns string[]
 */
export function fixturePaths(tmpRoot: string, top: import("node:fs").Dirent[] = topEntries(tmpRoot) ?? []): string[] {
  return directChildren(tmpRoot, top, (name) => familyOf(name).family === "fixture");
}

/**
 * @param tmpRoot the directory whose children are read
 * @param top its entries
 * @param wanted whether an entry's name is one to keep
 * @returns string[]
 */
function directChildren(tmpRoot: string, top: import("node:fs").Dirent[], wanted: (name: string) => boolean): string[] {
  return top.filter((entry) => entry.isDirectory() && wanted(entry.name)).map((entry) => join(tmpRoot, entry.name)).sort();
}

/**
 * The entries directly under `tmpRoot` in the aged family (A11-348), names only: whether one is the agent's, and how old, is read lazily by {@link classifyEntry},
 * for as many as the run can use. Entries of any type, because a log or a body file is as much a leftover as a directory.
 * @param tmpRoot the directory to walk
 * @param top its own entries, read from `tmpRoot` when omitted
 * @returns string[]
 */
export function agedPaths(tmpRoot: string, top: import("node:fs").Dirent[] = topEntries(tmpRoot) ?? []): string[] {
  return top.filter((entry) => agedFamilyOf(entry.name).family === "aged").map((entry) => join(tmpRoot, entry.name)).sort();
}

/**
 * The trees an earlier run began removing and did not finish, which are the first thing the next run does.
 * @param tmpRoot the directory whose children are read
 * @param top its entries, read from `tmpRoot` when omitted
 * @returns string[]
 */
export function doomedPaths(tmpRoot: string, top: import("node:fs").Dirent[] = topEntries(tmpRoot) ?? []): string[] {
  return directChildren(tmpRoot, top, (name) => name.startsWith(DOOMED_PREFIX));
}
