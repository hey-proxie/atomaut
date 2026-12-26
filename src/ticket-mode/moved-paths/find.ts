// @ts-check
/**
 * What a clone's default branch says became of a path (HEY-444): whether a merged pull request removed it, and the new name git gives it. Git's own history, as last fetched: nothing is fetched and no code host is asked.
 */
import type { Clone, DiffRow, Found, Removal } from "./find.types.ts";

/** How many times a new name that is itself gone is followed before the path has no new name. */
const MAX_FOLLOWS = 5;

/** The pull request's number in the subject of the commit that lands it: a merge commit's, or a squash's trailing `(#N)`. */
const PULL = /^Merge pull request #(\d+) from |\(#(\d+)\)$/;

/**
 * The move of `path` in `clone`, or null when the path is on the branch, was never removed since `since` (it is to be created), or was removed by no pull request.
 * @param clone the clone as this read asks it
 * @param path a path of its repository; a folder ends in `/`
 * @param since the ISO time before which a removal is not looked for
 */
export async function moveOf(clone: Clone, path: string, since: string): Promise<Found | null> {
  if (await isThere(clone, path)) return null;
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
  if (found.to === null || (await isThere(clone, found.to))) return found;
  if (follows === MAX_FOLLOWS) return { ...found, to: null };
  const next = await stepOf(clone, found.to, found.at);
  return next === null ? found : followed(clone, next, follows + 1);
}

/**
 * The one pull request that last removed `path` since `since`, and what it made of it, or null when none did.
 * @param clone the clone as this read asks it
 * @param path the path removed
 * @param since the ISO time before which a removal is not looked for
 */
async function stepOf(clone: Clone, path: string, since: string): Promise<Found | null> {
  const removal = await removalOf(clone, path, since);
  const number = removal === null ? null : PULL.exec(removal.subject);
  if (removal === null || number === null) return null;
  const rows = await rowsOf(clone, removal.commit);
  const added = rows.filter(({ status }) => status === "A").map((row) => row.path);
  return { to: renamedTo(rows, path), pull: Number(number[1] ?? number[2]), commit: removal.commit, at: removal.at, added };
}

/** Whether the branch of the clone (`git` in `folder`, at `ref`) has `path`. */
async function isThere({ git, folder, ref }: Clone, path: string): Promise<boolean> {
  const listed = await git(folder, ["ls-tree", "-z", "--name-only", ref, "--", path.replace(/\/$/, "")]);
  return listed !== "";
}

/** The last commit on the branch's own line (`git` in `folder`, at `ref`), since `since`, that removed `path` or a file under it, or null. */
async function removalOf({ git, folder, ref }: Clone, path: string, since: string): Promise<Removal | null> {
  const log = await git(folder, ["--literal-pathspecs", "log", "-1", "-s", "--first-parent", "--diff-merges=first-parent", "--no-renames", "--diff-filter=D",
    `--since=${since}`, "--format=%H%x00%cI%x00%s", ref, "--", path]);
  const [commit, at, subject] = log.trimEnd().split("\0", 3);
  return subject === undefined ? null : { commit, at, subject };
}

/** The files `commit` changed beyond its first parent, which is its pull request's file list: asked of `git` in `folder` once for each commit, and kept in `diffs`. */
async function rowsOf({ git, folder, diffs }: Clone, commit: string): Promise<readonly DiffRow[]> {
  const known = diffs.get(commit);
  if (known !== undefined) return known;
  const rows = parseRows(await git(folder, ["diff", "-z", "--name-status", "-M", `${commit}^1`, commit]));
  diffs.set(commit, rows);
  return rows;
}

/** The rows of the `output` of `git diff -z --name-status`: each a status, a path and, for a rename or copy, the new path. PURE. */
export function parseRows(output: string): DiffRow[] {
  const fields = output.split("\0").values();
  const rows: DiffRow[] = [];
  for (const status of fields) if (status !== "") rows.push(rowOf(status.charAt(0), fields));
  return rows;
}

/** The row of `status`, its paths taken from `fields`. */
function rowOf(status: string, fields: Iterator<string>): DiffRow {
  const path = String(fields.next().value);
  return status === "R" || status === "C" ? { status, path, to: String(fields.next().value) } : { status, path };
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
