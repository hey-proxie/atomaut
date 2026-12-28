// @ts-check
/**
 * One pass over the compile cache: what goes, what stays and what waits, read as a stream and removed one `unlink` at a time (HEY-320).
 * @module
 */
import { type Stats } from "node:fs";
import { basename, join } from "node:path";

import { takeByAge } from "./aged-folder.ts";
import { cacheFolderOf, rootRefusal, statOrNull } from "./cache-root.ts";
import type { CacheFolder } from "./cache-root.types.ts";
import type { Act } from "./index.types.ts";
import { doesGoOn, eachEntry, newPass, nodesNow } from "./pass.ts";
import type { Entry, Pass, SweepOptions } from "./pass.types.ts";
import { indexBytesOf, isOverIndexLimit, setAside } from "./set-aside.ts";
import type { FolderAt, FolderRef } from "./sweep.types.ts";
import { type Tally } from "./tally.ts";
import { takeWhole } from "./whole-folder.ts";

/** A version folder written to this recently is used by a program the search did not find, such as one that embeds Node. */
export const FOLDER_BUSY_MS = 24 * 60 * 60 * 1000;

/** One pass of `options`. THROWS for a root nothing may be removed under. */
export function sweep(options: SweepOptions): Tally {
  const refusal = rootRefusal(options.root);
  if (refusal !== null) throw new Error(`nothing was read or removed: ${refusal}`);
  const pass = newPass(options);
  options.pace.waitWhilePressed();
  takeFolders(pass);
  if (pass.tally.refused() > 0) pass.tally.note(`${pass.tally.refused()} entries could not be removed`);
  return pass.tally;
}

/** Every version folder of the `pass` in turn, in the order of {@link turnOf}. */
function takeFolders(pass: Pass): void {
  const folders = versionFolders(pass).map((folder) => ({ folder, turn: turnOf(pass, folder) })).toSorted((left, right) => left.turn - right.turn).map(({ folder }) => folder);
  for (const folder of folders) {
    if (doesGoOn(pass)) takeFolder(pass, folder);
  }
}

/**
 * When the `folder` is taken in the `pass`. A used one that keeps its name first, so that it is aged though a set-aside folder waits hours for a calm disk (HEY-509). Then a doomed one: a removal
 * this program began is finished before a new one starts. One of the pile that waits, which is only counted, goes last: counting millions of entries must not use up the time in which the other
 * folders are kept within the limit.
 */
function turnOf(pass: Pass, folder: CacheFolder): number {
  const path = join(pass.options.root, folder.name);
  const info = statOrNull(path);
  if (info !== null && isOnlyCounted(pass, folder, info)) return 3;
  if (folder.doomed) return 1;
  return info !== null && isOnlyAged(pass, folder, { path, info }) ? 0 : 2;
}

/** Whether the `folder`, at its `path` with its `info`, is one the `pass` only takes old entries from: used, and its index within the limit. */
function isOnlyAged(pass: Pass, folder: CacheFolder, { path, info }: FolderAt): boolean {
  return !isUnused(pass, folder, info.mtimeMs) && !isOverIndexLimit(indexBytesOf(pass, path, info));
}

/** Whether the `folder`, with its `info`, goes whole but waits in this `pass` for the permission. */
function isOnlyCounted(pass: Pass, folder: CacheFolder, info: Stats): boolean {
  const goesWhole = folder.doomed || isUnused(pass, folder, info.mtimeMs);
  return goesWhole && info.birthtimeMs < pass.options.pileBefore && !pass.options.mayClearPile();
}

/** The version folders under the root of the `pass`, which holds a handful of folders, so this list is small. A link is never a version folder. */
function versionFolders(pass: Pass): CacheFolder[] {
  const found: CacheFolder[] = [];
  if (statOrNull(pass.options.root) !== null) eachEntry(pass, pass.options.root, (entry) => sortName(pass, entry, found));
  return found;
}

/** Puts a version folder into `found`, and counts any other `entry` as unrecognised in the `pass`. */
function sortName(pass: Pass, entry: Entry, found: CacheFolder[]): void {
  const folder = entry.isDirectory() ? cacheFolderOf(entry.name, pass.options.uid) : null;
  if (folder === null) pass.tally.countUnrecognised();
  else found.push(folder);
}

/** In the `pass`, a doomed or unused `folder` goes whole, and every other is taken as a used one. */
function takeFolder(pass: Pass, folder: CacheFolder): void {
  const path = join(pass.options.root, folder.name);
  const info = statOrNull(path);
  if (info === null || !info.isDirectory()) return;
  if (folder.doomed || isUnused(pass, folder, info.mtimeMs)) goWhole(pass, path, info);
  else takeUsed(pass, path, info);
}

/** In the `pass`, the used folder at `path`, with its `info`, goes whole when it is set aside; otherwise its old entries are taken. */
function takeUsed(pass: Pass, path: string, info: Stats): void {
  const aside = setAside(pass, path, info);
  if (aside === null) readWhileThere(pass, { path, ino: info.ino }, () => takeByAge(pass, path));
  else takeWhole(pass, aside, info.birthtimeMs);
}

/** In the `pass`, takes whole the folder at `path`, with its `info`. A listing renames nothing itself, so a folder that moves under it was moved by the timer. */
function goWhole(pass: Pass, path: string, info: Stats): void {
  const take = (): void => takeWhole(pass, path, info.birthtimeMs);
  if (pass.options.mode === "listing") readWhileThere(pass, { path, ino: info.ino }, take);
  else take();
}

/** Runs `read` over `folder`, its path and the inode it had, in the `pass`. A listing can run beside the timer, which may rename the folder meanwhile: what was read of it is then not the whole. */
function readWhileThere(pass: Pass, folder: FolderRef, read: Act): void {
  readUnlessGone(read);
  if (statOrNull(folder.path)?.ino === folder.ino) return;
  pass.tally.cutShort();
  pass.tally.note(`${basename(folder.path)} was renamed while it was read: the figures are at least`);
}

/** Runs `read`, over a folder that may no longer be there to open. */
function readUnlessGone(read: Act): void {
  try {
    read();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

/** Whether no Node the `pass` knows of has the version of `folder` and nothing has written to it, at `written`, for a day. Never so when the search for Nodes cannot be trusted. */
function isUnused(pass: Pass, folder: CacheFolder, written: number): boolean {
  if (pass.options.now - written < FOLDER_BUSY_MS) return false;
  const nodes = nodesNow(pass);
  return pass.tally.trustsNodes() && !nodes.versions.has(folder.version);
}
