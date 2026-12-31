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
 * Python, because `os.scandir` takes a name, its inode number and its type from the directory entry, and reads no file: `ls -i` reads every one, GNU's too, which costs the random reads this order
 * saves. The folder and the number are arguments, never program text.
 */
const LIST_PROGRAM = [
  "import itertools, os, sys",
  "with os.scandir(os.fsencode(sys.argv[1])) as entries:",
  "    for entry in itertools.islice(entries, int(sys.argv[2])):",
  String.raw`        sys.stdout.buffer.write(b"%d %s%s\0" % (entry.inode(), entry.name, b"/" if entry.is_dir(follow_symlinks=False) else b""))`,
].join("\n");
const LIST_OUTPUT_BYTES = 1 << 28;
const RECORD = /^(\d+) ([^/]+)(\/?)$/;

/** The folder could not be listed with its inode numbers: the one failure after which it is emptied another way. */
export class UnlistableFolderError extends Error {
  override name = "UnlistableFolderError";
}

/** How many entries of `whole` have been removed, by its `fates`. */
export const removedOf = ({ fates }: Pick<Whole, "fates">): number => fates.get("removed") ?? 0;

/**
 * Empties the set-aside folder `whole`, batch by batch, handing each entry to `take` in inode order. False when the folder's turn ended with entries still to try: the time ran out, or a guard
 * no longer holds. THROWS {@link UnlistableFolderError} when the folder cannot be listed.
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

/** The next batch of the folder at `path`, by `list`. THROWS {@link UnlistableFolderError}. */
function listed(list: BatchLister, path: string): ListedEntry[] {
  try {
    return list(path, BATCH_ENTRIES);
  } catch (error) {
    throw new UnlistableFolderError((error as Error).message, { cause: error });
  }
}

/** Hands `take` the listed entry, by its `name` and whether it `isDirectory`, and says whether `whole` has one more removed for it. */
function didRemoveListed(whole: Whole, take: EntryTaker, { name, isDirectory }: ListedEntry): boolean {
  const before = removedOf(whole);
  take({ name, isDirectory: () => isDirectory });
  return removedOf(whole) > before;
}

/** The {@link BatchLister} over `python3`: at most `limit` entries of `folder`. `-I` keeps a module in the working folder from being imported. */
export function listBatch(folder: string, limit: number): ListedEntry[] {
  const run = spawnSync("python3", ["-I", "-c", LIST_PROGRAM, folder, String(limit)], { encoding: "utf8", maxBuffer: LIST_OUTPUT_BYTES });
  if (run.error !== undefined) throw run.error;
  if (run.status !== 0) throw new Error(`python3 could not list ${folder}: ${run.stderr.trim().split("\n").at(-1)}`);
  return run.stdout.split("\0").filter(Boolean).map(entryOf);
}

/** The entry one `record` of the listing names. THROWS for a record that is none, so that no guessed name is unlinked. PURE. */
function entryOf(record: string): ListedEntry {
  const found = RECORD.exec(record);
  if (found === null) throw new Error(`the listing printed an entry that cannot be read: ${JSON.stringify(record)}`);
  return { ino: Number(found[1]), name: found[2], isDirectory: found[3] === "/" };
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
