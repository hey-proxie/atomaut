// @ts-check
/**
 * A set-aside folder is emptied in inode order (HEY-509). ext4 lists a directory in the order of its name hash, so unlinking as listed reads a random block of the inode table for nearly every
 * file. The names are taken in batches with their inode numbers, sorted, and unlinked one at a time through the one place an entry is removed.
 * @module
 */
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { basename, join } from "node:path";
import { cacheFolderOf, statOrNull } from "./cache-root.ts";
import type { BatchLister, FolderIdentity, ListedEntry } from "./inode-order.types.ts";
import { doesGoOn } from "./pass.ts";
import type { EntryTaker } from "./pass.types.ts";
import type { Whole } from "./whole-folder.types.ts";

/** How many entries are listed, sorted and unlinked at a time. GNU `rm` takes 100,000, which is too few for a folder of millions. */
export const BATCH_ENTRIES = 500_000;

/**
 * The folder and the number are arguments, never shell text. Only GNU `ls` will do: with `-U` it streams, and `-i` and `-p` come from the directory entry, so no file is read. uutils' `ls`, which is
 * `ls` on Ubuntu 26.04, takes the same flags and reads every file, so it is refused; GNU's is `gnuls` there.
 */
const LIST_SCRIPT = [
  'ls="$(command -v gnuls || command -v ls)"',
  '"$ls" --version | grep -q "GNU coreutils" || { echo "$ls is not GNU ls, and another reads every file it lists" >&2; exit 1; }',
  '"$ls" -1UAip --zero -- "$1" | head -z -n "$2"',
].join("\n");
const LIST_OUTPUT_BYTES = 1 << 28;
const RECORD = /^ *(\d+) ([^/]+)(\/?)$/;

/** The folder could not be listed with its inode numbers: the one failure after which it is emptied another way. */
export class UnlistableFolder extends Error {}

/** How many entries of `whole` have been removed, by its `fates`. */
export const removedOf = ({ fates }: Pick<Whole, "fates">): number => fates.get("removed") ?? 0;

/**
 * Empties the set-aside folder `whole`, batch by batch, handing each entry to `take` in inode order. False when the folder's turn ended with entries still to try: the time ran out, or a guard
 * no longer holds. THROWS {@link UnlistableFolder} when the folder cannot be listed.
 */
export function didEmptyInInodeOrder(whole: Whole, take: EntryTaker): boolean {
  const held = statOrNull(whole.path);
  const kept = new Set<string>();
  while (mayTakeBatch(whole, held)) {
    if (!didRemoveBatch(whole, take, kept)) return whole.pass.tally.complete();
  }
  return false;
}

/** Waits until the disk is calm, then whether the next batch of `whole`, which was `held` when its turn began, may be taken. */
function mayTakeBatch(whole: Whole, held: FolderIdentity | null): boolean {
  const { pass, path } = whole;
  pass.options.pace.waitWhilePressed(pass.pacing);
  if (!doesGoOn(pass)) return false;
  const why = whyNotEmptied(whole, held);
  if (why === null) return true;
  pass.tally.cutShort();
  pass.tally.note(`${basename(path)} was left: ${why}`);
  return false;
}

/** Hands `take` the next batch of `whole`, but for the names in `kept`, which stayed before. False when it removed nothing: what is left cannot go. */
function didRemoveBatch(whole: Whole, take: EntryTaker, kept: Set<string>): boolean {
  const { pass, path } = whole;
  const before = removedOf(whole);
  const batch = listed(pass.options.listBatch ?? listBatch, path).filter(({ name }) => !kept.has(name)).toSorted((left, right) => left.ino - right.ino);
  for (const entry of batch) {
    if (!doesGoOn(pass)) break;
    if (!didRemoveListed(whole, take, entry)) kept.add(entry.name);
  }
  return removedOf(whole) > before;
}

/** The next batch of the folder at `path`, by `list`. THROWS {@link UnlistableFolder}. */
function listed(list: BatchLister, path: string): ListedEntry[] {
  try {
    return list(path, BATCH_ENTRIES);
  } catch (error) {
    throw new UnlistableFolder((error as Error).message, { cause: error });
  }
}

/** Hands `take` the listed entry, by its `name` and whether it `isDirectory`, and says whether `whole` has one more removed for it. */
function didRemoveListed(whole: Whole, take: EntryTaker, { name, isDirectory }: ListedEntry): boolean {
  const before = removedOf(whole);
  take({ name, isDirectory: () => isDirectory });
  return removedOf(whole) > before;
}

/**
 * The {@link BatchLister} over GNU `ls` and `head`: at most `limit` entries of `folder`. The pipeline's status is `head`'s, so a failing `ls` is known by what it says.
 */
export function listBatch(folder: string, limit: number): ListedEntry[] {
  const run = spawnSync("sh", ["-c", LIST_SCRIPT, "sh", folder, String(limit)], { encoding: "utf8", maxBuffer: LIST_OUTPUT_BYTES });
  if (run.error !== undefined) throw run.error;
  if (run.status !== 0 || run.stderr !== "") throw new Error(`ls could not list ${folder}: ${run.stderr.trim() || `exit ${run.status}`}`);
  return run.stdout.split("\0").filter(Boolean).map(entryOf);
}

/** The entry one `record` of `ls -ip --zero` names. THROWS for a record that is none, so that no guessed name is unlinked. PURE. */
function entryOf(record: string): ListedEntry {
  const found = RECORD.exec(record);
  if (found === null) throw new Error(`ls printed an entry that cannot be read: ${JSON.stringify(record)}`);
  return { ino: Number(found[1]), name: found[2]!, isDirectory: found[3] === "/" };
}

/** Why nothing more of the folder at `path`, taken in `pass` and of the pile when `isPiled`, may be removed, or null when it may. `held` is what it was when its turn began. */
function whyNotEmptied({ pass, path, isPiled }: Whole, held: FolderIdentity | null): string | null {
  const { root, uid, mode, mayClearPile } = pass.options;
  const name = basename(path);
  if (!cacheFolderOf(name, uid)?.doomed) return "its name is not a set-aside one";
  const info = statOrNull(path);
  if (!info?.isDirectory()) return "it is not a directory";
  if (realpathSync(path) !== join(realpathSync(root), name)) return "its real path is not inside the cache";
  if (info.dev !== statOrNull(root)?.dev) return "it is on another device than the cache";
  if (info.dev !== held?.dev || info.ino !== held.ino) return "it is not the folder its turn began with";
  const isAllowed = !isPiled || mayClearPile();
  return mode === "pass" && isAllowed ? null : "it may no longer be removed";
}
