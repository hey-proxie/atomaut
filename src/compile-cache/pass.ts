// @ts-check
/**
 * What one pass over the compile cache is asked and what it has found, and the two things every folder of it needs: its entries one at a time, and the one place an entry is removed (HEY-320).
 * @module
 */
import { opendirSync, unlinkSync } from "node:fs";
import { basename, dirname } from "node:path";
import { cacheFolderOf } from "./cache-root.ts";
import { Tally } from "./tally.ts";
import type { EntryStream, EntryTaker, Pass, SweepOptions } from "./pass.types.ts";

/** A pass of `options` that has found nothing yet. */
export function newPass(options: SweepOptions): Pass {
  const tally = new Tally();
  for (const why of options.nodes.unsure) tally.note(`no folder is taken whole: ${why}`);
  return { options, tally };
}

/** Hands each entry of `directory` to `take`, one at a time, while the `pass` has time. */
export function eachEntry(pass: Pass, directory: string, take: EntryTaker): void {
  const stream: EntryStream = (pass.options.openDir ?? opendirSync)(directory);
  try {
    for (let entry = stream.readSync(); entry !== null && doesGoOn(pass); entry = stream.readSync()) take(entry);
  } finally {
    stream.closeSync();
  }
}

/** Whether the `pass` still has time; once it has not, its figures are "at least". */
export function doesGoOn(pass: Pass): boolean {
  const inTime = pass.options.pace.inTime();
  if (!inTime) pass.tally.cutShort();
  return inTime;
}

/** THE ONE PLACE AN ENTRY IS REMOVED by the `pass`: `path`, a direct child of the version folder `folder` of the root, unlinked and never followed. False when it is still there. */
export function didRemoveEntry(pass: Pass, folder: string, path: string): boolean {
  const { root, uid, pace } = pass.options;
  if (dirname(path) !== folder || dirname(folder) !== root || cacheFolderOf(basename(folder), uid) === null) {
    throw new Error(`refused at the delete: ${path} is not inside a version folder of ${root}`);
  }
  const isGone = doesGoOn(pass) && didUnlink(pass, path);
  if (isGone) pace.removed();
  return isGone;
}

/** Unlinks `path`; a failure other than its having gone already is counted in the `pass`. */
function didUnlink(pass: Pass, path: string): boolean {
  try {
    unlinkSync(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") pass.tally.refuse();
    return false;
  }
}

/** Node makes no directory in a version folder, so the one at `path` is left and said in the `pass`. */
export function noteDirectory(pass: Pass, path: string): void {
  pass.tally.note(`${path} is a directory and was left`);
}
