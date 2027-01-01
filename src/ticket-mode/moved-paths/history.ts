// @ts-check
/**
 * What a clone's default branch holds and removed, asked of git once for each commit (HEY-677): one `ls-tree` says which of all the asked paths are there and one `log` finds the last removals of those that are not. The answers are
 * kept with the commit they are true of, and when the branch moves forward only the commits it moved by are searched.
 */
import { posix } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import type { AtCommit, Clone, Dated, History, LoggedCommit, Removal, Removed, Search, Searched } from "./find.types.ts";
import { parseLog } from "./git-output.ts";
import type { Claims } from "./read.types.ts";

const MS_PER_SECOND = 1000;

/** How the commits of the default branch's own line are logged, as {@link parseLog} reads them. */
const LOG = ["log", "--first-parent", "--diff-merges=first-parent", "--no-renames", "--name-status", "-z", "--format=%x01%H%x00%cI%x00%s"];

/** A history that has read nothing. */
export const emptyHistory = (): History => ({ head: "", there: new Map(), removals: new Map() });

/**
 * Bring what the history of `clone` keeps to the commit its branch is at now: what was searched is carried over the commits the branch moved by, or dropped when it did not move forward or a path needs a search anyway.
 * @param clone the clone as this read asks it
 * @param claims the paths about to be asked
 */
export async function advance(clone: Clone, claims: Claims): Promise<void> {
  const { head, history } = clone;
  if (history.head === head) return;
  const there = await locate(clone, [claims, history.removals].flatMap((paths) => paths.keys().toArray()));
  const isCarried = unsearched({ ...history, there }, claims).length === 0 && (await didCarry(clone));
  if (!isCarried) history.removals.clear();
  Object.assign(history, { head, there });
}

/**
 * Learn of each path of `claims` whether the branch has it and, for one it has not, its last removal: at most one `ls-tree` and one `log`, and none for what is already known.
 * @param clone the clone as this read asks it, at the commit {@link advance} brought its history to
 * @param claims the paths asked about, each with the time from which its removal matters
 */
export async function lookUp(clone: Clone, claims: Claims): Promise<void> {
  const { history: { there }, asked } = clone;
  for (const path of claims.keys()) asked.add(path);
  const unlocated = claims.keys().filter((path) => !there.has(path)).toArray();
  const located = await locate(clone, unlocated);
  for (const [path, isThere] of located) there.set(path, isThere);
  await search(clone, unsearched(clone.history, claims));
  keepAsSearched(clone.history, claims);
}

/**
 * Keep in `removals` each path of `claims` that is `there` on the branch as searched, so that the commits the branch moves by are searched for it too.
 * A folder is not: a file may stand at its name, whose removal is not the folder's, so a folder that is gone is searched for afresh.
 */
function keepAsSearched({ there, removals }: History, claims: Claims): void {
  for (const [path, since] of claims) if (!path.endsWith("/") && there.get(path) === true && !removals.has(path)) removals.set(path, { since, removal: null });
}

/** The last removal of `path` since `since` that a history keeps in its `removals`, or null. PURE. */
export function removalSince({ removals }: History, path: string, since: number): Removal | null {
  const removal = removals.get(path)?.removal ?? null;
  return removal !== null && Date.parse(removal.at) >= wholeSecond(since) ? removal : null;
}

/** The time `at` to the whole second, as git's times are. PURE. */
const wholeSecond = (at: number): number => at - (at % MS_PER_SECOND);

/** The paths of `claims` that are not `there` on the branch and that `removals` does not hold as searched as far back as their time. PURE. */
const unsearched = ({ there, removals }: History, claims: Claims): Dated[] =>
  [...claims].filter(([path, since]) => there.get(path) !== true && (removals.get(path)?.since ?? Infinity) > since);

/** `path` as git lists it: normalised, a folder without its `/`. PURE. */
const nameOf = (path: string): string => posix.normalize(path).replace(/\/$/, "");

/** Which of `paths` the commit `head` of the clone has (`git` in `folder`), by one listing of those paths and the folders above them: without `-t` a folder asked beside a file under it is walked through and not listed. */
async function locate({ git, folder, head }: Clone, paths: readonly string[]): Promise<Map<string, boolean>> {
  if (paths.length === 0) return new Map();
  const names = [...new Set(paths.map(nameOf))];
  const output = await git(folder, ["--literal-pathspecs", "ls-tree", "-t", "-z", "--name-only", head, "--", ...names]);
  const listed = new Set(output.split("\0"));
  return new Map(paths.map((path) => [path, nameOf(path) === "." || listed.has(nameOf(path))]));
}

/** Search the whole line of `head` (`git` in `folder`) for the last removal of each of the `paths`, each with its time, by one `log`, and keep what it finds in `history`. */
async function search({ git, folder, head, history }: Clone, paths: readonly Dated[]): Promise<void> {
  if (paths.length === 0) return;
  const found = await searchTogether({ git, folder, head }, paths);
  for (const [path, since, removal] of found) history.removals.set(path, { since, removal });
}

/** The last removal of each of the `paths` in `clone` by one `log` of all of them, or one path at a time when that lists more than git's output is taken. */
async function searchTogether(clone: AtCommit, paths: readonly Dated[]): Promise<Removed[]> {
  const earliest = Math.min(...paths.map(([, since]) => since));
  const logged = await attemptAsync(() => removalsLog(clone, { since: earliest, paths: paths.map(([path]) => path) }));
  if (!logged.ok) return searchOneByOne(clone, paths, logged.error);
  const commits = parseLog(logged.value);
  return paths.map(([path, since]) => [path, since, lastRemoval(commits, path)]);
}

/** The last removal of each of the `paths` in `clone` by a `log` of its own that lists no file, when `error` says the log of them all was too long. Throws any other `error`. */
async function searchOneByOne(clone: AtCommit, paths: readonly Dated[], error: unknown): Promise<Removed[]> {
  if ((error as NodeJS.ErrnoException).code !== "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") throw error;
  const found: Removed[] = [];
  for (const [path, since] of paths) {
    const [last] = parseLog(await removalsLog(clone, { since, paths: [path], limit: ["-1", "-s"] }));
    found.push([path, since, last === undefined ? null : { commit: last.commit, at: last.at, subject: last.subject }]);
  }
  return found;
}

/** The `log` of the commits of the line of `head` (`git` in `folder`) that removed something of the asked `paths` since `since`, cut short by `limit`. */
function removalsLog({ git, folder, head }: AtCommit, { since, paths, limit = [] }: Search): Promise<string> {
  return git(folder, ["--literal-pathspecs", ...LOG, ...limit, "--diff-filter=D", `--since=${new Date(since).toISOString()}`, head, "--", ...paths]);
}

/**
 * Search the commits the branch moved by, from the commit the history of `clone` is at, and keep the newer removals they made. False when that commit is not on the new one's own line, as after a rewrite.
 * @param clone the clone as this read asks it
 * @param clone.git runs git
 * @param clone.folder the clone's folder
 * @param clone.head the commit the branch is at now
 * @param clone.history what earlier reads kept
 */
async function didCarry({ git, folder, head, history }: Clone): Promise<boolean> {
  if (history.removals.size === 0) return true;
  const commits = await commitsSince({ git, folder, head }, history.head);
  if (commits === null) return false;
  for (const [path, searched] of history.removals) history.removals.set(path, carried(searched, lastRemoval(commits, path)));
  return true;
}

/**
 * The commits of the line of `head` (`git` in `folder`) that are newer than `old`, newest first, or null when `old` is not on it or git cannot say, as of a commit the clone no longer has.
 * The whole line is then searched again, which says what is wrong if anything is.
 */
async function commitsSince({ git, folder, head }: AtCommit, old: string): Promise<readonly LoggedCommit[] | null> {
  const logged = await attemptAsync(() => git(folder, [...LOG, head, "--not", `${old}^@`]));
  if (!logged.ok) return null;
  const commits = parseLog(logged.value);
  const at = commits.findIndex(({ commit }) => commit === old);
  return at === -1 ? null : commits.slice(0, at);
}

/** `searched` with the `newer` removal, when there is one that its search reaches back to. PURE. */
const carried = (searched: Searched, newer: Removal | null): Searched =>
  newer !== null && Date.parse(newer.at) >= wholeSecond(searched.since) ? { since: searched.since, removal: newer } : searched;

/** The first of `commits`, newest first, that removed `path` or, for a folder or a path that was one, a file under it. PURE. */
function lastRemoval(commits: readonly LoggedCommit[], path: string): Removal | null {
  const name = nameOf(path);
  const under = `${name}/`;
  const isRemoved = (file: string): boolean => file.startsWith(under) || (file === name && !path.endsWith("/"));
  const found = commits.find(({ rows }) => rows.some((row) => row.status === "D" && isRemoved(row.path)));
  return found === undefined ? null : { commit: found.commit, at: found.at, subject: found.subject };
}
