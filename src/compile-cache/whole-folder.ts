// @ts-check
/**
 * A version folder that goes whole, because no Node uses it (HEY-320) or because it was set aside (HEY-390): renamed to its doomed name, emptied one `unlink` at a time, then removed.
 * @module
 */
import { renameSync, rmdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { DOOMED_PREFIX } from "./cache-root.ts";
import { SizeSample } from "./figures.ts";
import type { Act } from "./index.types.ts";
import { didEmptyInInodeOrder, removedOf, UnlistableFolderError } from "./inode-order.ts";
import { LOOKS_PER_PAUSE, SET_ASIDE_PACE } from "./pace.ts";
import { didRemoveEntry, doesGoOn, eachEntry, noteDirectory } from "./pass.ts";
import type { Entry, Pass } from "./pass.types.ts";
import type { Fate } from "./tally.types.ts";
import type { RenameOutcome, Walk, Whole } from "./whole-folder.types.ts";

/** A set-aside folder's progress is said after each this many removals. */
export const PROGRESS_EVERY = 100_000;

/** Takes, or counts, in the `pass` the folder at `path`, made at `created`. */
export function takeWhole(pass: Pass, path: string, created: number): void {
  const label = basename(path).startsWith(DOOMED_PREFIX) ? "being emptied" : "unused";
  const isPiled = isInPile(pass, created);
  const renamed = canGo(pass, { isPiled }) ? doomed(pass, path) : null;
  const isTaken = renamed !== null;
  const target = renamed ?? path;
  const whole: Whole = { pass, path: target, label, isPiled, taken: isTaken, sample: new SizeSample(), fates: new Map() };
  const isWalked = isTaken ? didEmpty(whole) : didRead(whole);
  count(whole);
  if (isTaken && isWalked && canSweepAway(whole)) removeEmptied(pass, target);
}

/** Whether the folder `whole`, walked to its end, may itself be removed. */
const canSweepAway = (whole: Whole): boolean => canGo(whole.pass, whole) && whole.pass.tally.complete();

/** Counts the entries of a folder `whole` that the run does not take, in the order the stream gives. */
function didRead(whole: Whole): boolean {
  eachEntry(whole.pass, whole.path, (entry) => takeEntry(whole, entry));
  return true;
}

/** Empties the set-aside folder `whole` in inode order, at its own pace, saying how far it is. False when its turn ended early. */
function didEmpty(whole: Whole): boolean {
  const total = countEntries(whole);
  const paced: Whole = { ...whole, pass: { ...whole.pass, pacing: SET_ASIDE_PACE } };
  const isWalked = didWalk(whole, () => didEmptyInInodeOrder(paced, (entry) => takeSaying(paced, entry, total)));
  sayProgress(whole, total);
  return isWalked;
}

/** Takes one `entry` of the set-aside folder `whole`, of `total` entries, and says how far it is at every {@link PROGRESS_EVERY}th removal. */
function takeSaying(whole: Whole, entry: Entry, total: number | null): void {
  const before = removedOf(whole);
  takeEntry(whole, entry);
  const removed = removedOf(whole);
  if (removed > before && removed % PROGRESS_EVERY === 0) sayProgress(whole, total);
}

/** Runs `inInodeOrder` over `whole`; where the folder cannot be listed so, takes its entries as the stream gives them, at the pace of an aged folder. */
function didWalk(whole: Whole, inInodeOrder: Walk): boolean {
  try {
    return inInodeOrder();
  } catch (error) {
    if (!(error instanceof UnlistableFolderError)) throw error;
    return didReadUnlisted(whole, error.message);
  }
}

/** Takes the entries of `whole` as the stream gives them, and says `why` it is not in inode order. */
function didReadUnlisted(whole: Whole, why: string): boolean {
  whole.pass.tally.note(`${basename(whole.path)} is emptied in the order its directory gives, not in inode order: ${why}`);
  return didRead(whole);
}

/** How many entries the folder `whole` holds, read with no pause but while the disk is pressed; null when the run's time ended the count. */
function countEntries(whole: Whole): number | null {
  const { pass, path } = whole;
  let count = 0;
  pass.options.pace.waitWhilePressed(SET_ASIDE_PACE);
  eachEntry(pass, path, () => {
    count += 1;
    if (count % LOOKS_PER_PAUSE === 0) pass.options.pace.waitWhilePressed(SET_ASIDE_PACE);
  });
  return doesGoOn(pass) ? count : null;
}

/** Says how far the emptying of `whole`, which held `total` entries, has got. A line that cannot be written stops nothing. */
function sayProgress(whole: Whole, total: number | null): void {
  const { pass, path } = whole;
  const removed = removedOf(whole);
  const left = total === null ? "unknown" : String(Math.max(0, total - removed));
  try {
    pass.options.say(`compile-cache-progress folder=${basename(path)} removed=${removed} left_estimate=${left}`);
  } catch (error) {
    pass.tally.note(`progress could not be written: ${(error as Error).message}`);
  }
}

/** Whether a folder made at `created` is of the pile the `pass` waits for the permission to take. */
export const isInPile = (pass: Pass, created: number): boolean => created < pass.options.pileBefore;

/** Whether this `pass` may remove the `folder`. */
function canGo(pass: Pass, folder: Pick<Whole, "isPiled">): boolean {
  return pass.options.mode === "pass" && (!folder.isPiled || pass.options.mayClearPile());
}

/** The folder's doomed name, renaming `path` to it first; null when the rename failed, which the `pass` says and which leaves it as it was. */
function doomed(pass: Pass, path: string): string | null {
  const name = basename(path);
  if (name.startsWith(DOOMED_PREFIX)) return path;
  const renamed = renameToDoomed(path);
  if ("target" in renamed) return renamed.target;
  pass.tally.note(`${name} could not be renamed and was left: ${renamed.failure}`);
  return null;
}

/** The doomed name of the version folder at `path`. PURE. */
export const doomedPathOf = (path: string): string => join(dirname(path), DOOMED_PREFIX + basename(path));

/** Renames the version folder at `path` to its doomed name: where it now is, or why it is still where it was. */
export function renameToDoomed(path: string): RenameOutcome {
  const target = doomedPathOf(path);
  const failure = failureOf(() => renameSync(path, target));
  return failure === null ? { target } : { failure };
}

/** One `entry` of the folder `whole`: removed, or counted as what waits or stays. */
function takeEntry(whole: Whole, entry: Entry): void {
  const child = join(whole.path, entry.name);
  if (entry.isDirectory()) return noteDirectory(whole.pass, child);
  whole.sample.see(child);
  if (whole.pass.pacing === undefined) whole.pass.options.pace.looked();
  const fate = fateOf(whole, child);
  whole.fates.set(fate, (whole.fates.get(fate) ?? 0) + 1);
}

/** Removes `child` when the run takes its folder `whole`, and says what became of it. */
function fateOf(whole: Whole, child: string): Fate {
  const { pass, path, isPiled, taken } = whole;
  if (taken && canGo(pass, whole)) return didRemoveEntry(pass, path, child) ? "removed" : "left";
  return isPiled && !pass.options.mayClearPile() ? "waiting" : "left";
}

/** Adds what became of the folder `whole` to its pass's figures. */
function count(whole: Whole): void {
  const { pass, path, label, sample, fates } = whole;
  const of = (fate: Fate): number => fates.get(fate) ?? 0;
  for (const fate of ["removed", "left", "waiting"] as const) pass.tally.add(fate, sample.figure(of(fate)));
  if (sample.seen() > 0) pass.tally.estimate();
  pass.tally.folder(`${basename(path)}: ${label}, ${sample.seen()} entries: ${of("removed")} removed, ${of("waiting")} waiting`);
}

/** Removes the emptied folder at `path`; one that is not empty is left and said in the `pass`. */
function removeEmptied(pass: Pass, path: string): void {
  const failure = failureOf(() => rmdirSync(path));
  if (failure !== null) pass.tally.note(`${basename(path)} was left: ${failure}`);
}

/** Runs `act`, and answers why it failed, or null. */
function failureOf(act: Act): string | null {
  try {
    act();
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}
