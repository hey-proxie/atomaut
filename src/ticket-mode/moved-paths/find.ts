// @ts-check
/**
 * What a clone's default branch says became of a path (HEY-444): whether a merged pull request removed it, and the new name git gives it. Git's own history, as last fetched: nothing is fetched and no code host is asked.
 */
import type { Clone, DiffRow, Found } from "./find.types.ts";
import { parseRows } from "./git-output.ts";
import { advance, lookUp, removalSince } from "./history.ts";
import type { Claims } from "./read.types.ts";

/** How many times a new name that is itself gone is followed before the path has no new name. */
const MAX_FOLLOWS = 5;

/** The pull request's number in the subject of the commit that lands it: a merge commit's, or a squash's trailing `(#N)`. */
const PULL = /^Merge pull request #(\d+) from |\(#(\d+)\)$/;

/**
 * The move of each path of `claims` in `clone`, by that path. A path has none when it is on the branch, was never removed since its time (it is to be created), or was removed by no pull request.
 * @param clone the clone as this read asks it
 * @param claims paths of its repository, each with the time before which a removal is not looked for; a folder ends in `/`
 */
export async function movesOf(clone: Clone, claims: Claims): Promise<Map<string, Found>> {
  await advance(clone, claims);
  await lookUp(clone, claims);
  const moves = new Map<string, Found>();
  for (const [path, since] of claims) {
    const found = await moveOf(clone, path, since);
    if (found !== null) moves.set(path, found);
  }
  return moves;
}

/** The move of the looked up `path` since `since` in `clone`, or null. */
async function moveOf(clone: Clone, path: string, since: number): Promise<Found | null> {
  if (clone.history.there.get(path) === true) return null;
  const first = await stepOf(clone, path, since);
  return first === null ? null : followed(clone, first, 0);
}

/**
 * `found`, with its new name followed to what that is now while it is itself gone, at most {@link MAX_FOLLOWS} times.
 * @param clone the clone as this read asks it
 * @param found the move so far
 * @param follows how many times it has been followed
 */
async function followed(clone: Clone, found: Found, follows: number): Promise<Found> {
  const { to } = found;
  if (to === null) return found;
  const since = Date.parse(found.at);
  await lookUp(clone, new Map([[to, since]]));
  if (clone.history.there.get(to) === true) return found;
  if (follows === MAX_FOLLOWS) return { ...found, to: null };
  const next = await stepOf(clone, to, since);
  return next === null ? found : followed(clone, next, follows + 1);
}

/**
 * The one pull request that last removed the looked up `path` since `since`, and what it made of it, or null when none did.
 * @param clone the clone as this read asks it
 * @param path the path removed
 * @param since the time before which a removal is not looked for
 */
async function stepOf(clone: Clone, path: string, since: number): Promise<Found | null> {
  const removal = removalSince(clone.history, path, since);
  const number = removal === null ? null : PULL.exec(removal.subject);
  if (removal === null || number === null) return null;
  const rows = await rowsOf(clone, removal.commit);
  const added = rows.filter(({ status }) => status === "A").map((row) => row.path);
  return { to: renamedTo(rows, path), pull: Number(number[1] ?? number[2]), commit: removal.commit, at: removal.at, added };
}

/** The files `commit` changed beyond its first parent, which is its pull request's file list: asked of `git` in `folder` once for each commit, and kept in `diffs`. */
async function rowsOf({ git, folder, diffs }: Clone, commit: string): Promise<readonly DiffRow[]> {
  const known = diffs.get(commit);
  if (known !== undefined) return known;
  const rows = parseRows(await git(folder, ["diff", "-z", "--name-status", "-M", `${commit}^1`, commit]));
  diffs.set(commit, rows);
  return rows;
}

/**
 * The new name `rows` give `path`, or null for none. A folder has one only when every file under it was renamed to the same new folder. PURE.
 * @param rows the pull request's file list
 * @param path a file, or a folder ending in `/`
 */
function renamedTo(rows: readonly DiffRow[], path: string): string | null {
  if (!path.endsWith("/")) return rows.find((row) => row.status === "R" && row.path === path)?.to ?? null;
  const under = rows.filter((row) => (row.status === "R" || row.status === "D") && row.path.startsWith(path));
  const folders = new Set(under.map((row) => newFolderOf(row, path)));
  const [folder] = folders;
  return folders.size === 1 ? folder : null;
}

/** The folder that stands where `folder` did for the file renamed from `path` to `to`: null when the file was removed (no `to`), or renamed so that its name under the folder changed. PURE. */
function newFolderOf({ path, to }: DiffRow, folder: string): string | null {
  const under = path.slice(folder.length);
  return to?.endsWith(`/${under}`) === true ? to.slice(0, -under.length) : null;
}
