/** The faults of what a checkout changed since it left `base`: committed, staged, unstaged and untracked. It reads only, and needs no copy, share or test. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { gitIn, pathsOf } from "../git.ts";
import type { Fault } from "../index.types.ts";
import type { ChangedFile, Listing } from "../index/fault-making.types.ts";
import { changedFilesOf, wholeFileHunk } from "./diff.ts";
import { emittedOf, faultsOf } from "./faults.ts";

/** The sources a fault can be made in: TypeScript, not its declarations. */
const SOURCE = /(?<!\.d)\.tsx?$/;

/** Sources that hold code but get no fault of their own. */
const OTHER_SOURCE = /\.(?:py|[cm]?js|jsx|rs|go|rb|sh|java|kt|swift|c|cc|cpp|h|cs|php)$/;

/** The files of the checkout at `root` that changed since `since` in a language no fault is made in. */
export async function otherSourcesOf(root: string, since: string): Promise<string[]> {
  const changed = await changedPathsOf(root, since);
  return changed.filter((path) => OTHER_SOURCE.test(path));
}

/** The files of the checkout at `root` that were added or changed since `since`: committed, staged, unstaged and untracked. */
export async function changedPathsOf(root: string, since: string): Promise<string[]> {
  const changed = await gitIn(root, ["diff", "--name-only", "-z", "--no-ext-diff", "--diff-filter=AMR", since, "--"]);
  const untracked = await gitIn(root, ["ls-files", "-z", "--others", "--exclude-standard"]);
  return [...new Set([...pathsOf(changed), ...pathsOf(untracked)])];
}

/** The merge base of `HEAD` in the checkout at `root` with `base`; it rejects when there is none. */
export async function mergeBaseOf(root: string, base: string): Promise<string> {
  const found = await gitIn(root, ["merge-base", "HEAD", base]);
  return found.trim();
}

/** The faults of every TypeScript file of the checkout at `root` that changed since the commit `since`, and how many lines of each file changed. */
export async function listFaults(root: string, since: string): Promise<Listing> {
  const diff = await gitIn(root, ["diff", "-U0", "-M", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", "--diff-filter=AMR", since, "--"]);
  const changed = [...changedFilesOf(diff).filter(({ path }) => SOURCE.test(path)), ...(await untrackedFiles(root))];
  const faults = ordered(await Promise.all(changed.map((file) => faultsIn(root, since, file))));
  return { faults, changedLines: new Map(changed.map(({ path, hunks }) => [path, hunks.reduce((sum, { from, to }) => sum + to - from + 1, 0)])) };
}

async function untrackedFiles(root: string): Promise<ChangedFile[]> {
  const listing = await gitIn(root, ["ls-files", "-z", "--others", "--exclude-standard"]);
  const listed = pathsOf(listing).filter((path) => SOURCE.test(path));
  return Promise.all(listed.map(async (path) => ({ path, oldPath: null, hunks: [wholeFileHunk(await readFile(join(root, path), "utf8"))] })));
}

/** The faults of the `hunks` of `path` in the checkout at `root`: none when what it runs is what `oldPath` ran at `since`, only its types or comments having changed. */
async function faultsIn(root: string, since: string, { path, oldPath, hunks }: ChangedFile): Promise<Fault[]> {
  const source = await readFile(join(root, path), "utf8");
  if (oldPath !== null && emittedOf(path, await gitIn(root, ["show", `${since}:${oldPath}`])) === emittedOf(path, source)) return [];
  return faultsOf(path, source, hunks);
}

/** The faults of `groups`, one group for a file, in the order they are tried: those of what the code does before those of its literals and list members, which are most of them and matter least. */
function ordered(groups: readonly Fault[][]): Fault[] {
  return [false, true].flatMap((isData) => interleaved(groups.map((group) => group.filter((fault) => Boolean(fault.isData) === isData))));
}

/** The faults of the files in turn, one from each of `groups`, so that a time limit does not leave a whole file untried. */
function interleaved(groups: readonly Fault[][]): Fault[] {
  const longest = Math.max(0, ...groups.map((group) => group.length));
  return Array.from({ length: longest }, (_, at) => groups.flatMap((group) => group.slice(at, at + 1))).flat();
}
