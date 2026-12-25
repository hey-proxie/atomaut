// @ts-check
/**
 * What one pass over the compile cache is asked and what it has found, and the two things every folder of it needs: its entries one at a time, and the one place an entry is removed (HEY-320).
 * @module
 */
import { opendirSync, unlinkSync, type Dirent } from "node:fs";
import { basename, dirname } from "node:path";
import { cacheFolderOf } from "./cache-root.ts";
import { type NodesInUse } from "./nodes-in-use.ts";
import { type Pace } from "./pace.ts";
import { Tally } from "./tally.ts";

export type Entry = Pick<Dirent, "name" | "isDirectory">;

/** A directory read one entry at a time. */
export type EntryStream = Readonly<{ readSync: () => Entry | null; closeSync: () => void }>;

/** A used folder that was renamed because its index was over the limit: its name before the rename. */
export type SetAsideFolder = Readonly<{ folder: string; indexBytes: number }>;

export type SweepOptions = Readonly<{
  root: string;
  uid: number;
  nodes: NodesInUse;
  pace: Pace;
  now: number;
  /** Entries and unused folders from before this are the pile. */
  pileBefore: number;
  /** Whether this run may remove at all: the timer's does, a listing does not. */
  mode: "pass" | "listing";
  /** Whether the person allows the pile to go. Asked at each removal of it, so taking it back stops a run. */
  mayClearPile: () => boolean;
  /** False where the mount records no reads (`noatime`). */
  readsRecorded: boolean;
  openDir?: (path: string) => EntryStream;
  /** The size of the index of the folder at a path; its own size where this is not given. */
  indexBytes?: (path: string) => number;
  /** Keeps what was just set aside, before any of it is removed. */
  recordSetAside: (aside: SetAsideFolder) => void;
}>;

export type Pass = Readonly<{ options: SweepOptions; tally: Tally }>;

/** A pass of `options` that has found nothing yet. */
export function newPass(options: SweepOptions): Pass {
  const tally = new Tally();
  for (const why of options.nodes.unsure) tally.note(`no folder is taken whole: ${why}`);
  return { options, tally };
}

/** Hands each entry of `dir` to `take`, one at a time, while the `pass` has time. */
export function eachEntry(pass: Pass, dir: string, take: (entry: Entry) => void): void {
  const stream: EntryStream = (pass.options.openDir ?? opendirSync)(dir);
  try {
    for (let entry = stream.readSync(); entry !== null && goesOn(pass); entry = stream.readSync()) take(entry);
  } finally {
    stream.closeSync();
  }
}

/** Whether the `pass` still has time; once it has not, its figures are "at least". */
export function goesOn(pass: Pass): boolean {
  const inTime = pass.options.pace.inTime();
  if (!inTime) pass.tally.cutShort();
  return inTime;
}

/** THE ONE PLACE AN ENTRY IS REMOVED by the `pass`: `path`, a direct child of the version folder `folder` of the root, unlinked and never followed. False when it is still there. */
export function removeEntry(pass: Pass, folder: string, path: string): boolean {
  const { root, uid, pace } = pass.options;
  if (dirname(path) !== folder || dirname(folder) !== root || cacheFolderOf(basename(folder), uid) === null) {
    throw new Error(`refused at the delete: ${path} is not inside a version folder of ${root}`);
  }
  const gone = goesOn(pass) && unlinked(pass, path);
  if (gone) pace.removed();
  return gone;
}

/** Unlinks `path`; a failure other than its having gone already is counted in the `pass`. */
function unlinked(pass: Pass, path: string): boolean {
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
