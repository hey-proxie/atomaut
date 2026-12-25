// @ts-check
/**
 * A version folder that goes whole, because no Node uses it (HEY-320) or because it was set aside (HEY-390): renamed to its doomed name, emptied one `unlink` at a time, then removed.
 * @module
 */
import { renameSync, rmdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { DOOMED_PREFIX } from "./cache-root.ts";
import { SizeSample } from "./figures.ts";
import { eachEntry, noteDirectory, removeEntry, type Entry, type Pass } from "./pass.ts";
import { type Fate } from "./tally.ts";

type Whole = {
  pass: Pass;
  /** Where the folder is while it is read. */
  path: string;
  /** What the run's line says of it: a folder that already had its doomed name may have been set aside while in use, so it is not called unused. */
  label: "unused" | "being emptied";
  /** Whether it was made before the first run, so it waits for the permission. A creation time of 0 is unknown and counts as before. */
  inPile: boolean;
  /** Whether this run removes it: decided once, so a permission given while it is counted waits for the next run, which renames it first. */
  taken: boolean;
  sample: SizeSample;
  fates: Map<Fate, number>;
};

/** Takes, or counts, in the `pass` the folder at `path`, made at `created`. */
export function takeWhole(pass: Pass, path: string, created: number): void {
  const label = basename(path).startsWith(DOOMED_PREFIX) ? "being emptied" : "unused";
  const inPile = isInPile(pass, created);
  const renamed = mayGo(pass, { inPile }) ? doomed(pass, path) : null;
  const taken = renamed !== null;
  const target = renamed ?? path;
  const whole: Whole = { pass, path: target, label, inPile, taken, sample: new SizeSample(), fates: new Map() };
  eachEntry(pass, target, (entry) => takeEntry(whole, entry));
  count(whole);
  if (taken && mayGo(pass, { inPile }) && pass.tally.complete()) removeEmptied(pass, target);
}

/** Whether a folder made at `created` is of the pile the `pass` waits for the permission to take. */
export const isInPile = (pass: Pass, created: number): boolean => created < pass.options.pileBefore;

/** Whether this `pass` may remove the `folder`. */
function mayGo(pass: Pass, folder: Pick<Whole, "inPile">): boolean {
  return pass.options.mode === "pass" && (!folder.inPile || pass.options.mayClearPile());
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
export function renameToDoomed(path: string): Readonly<{ target: string }> | Readonly<{ failure: string }> {
  const target = doomedPathOf(path);
  const failure = failureOf(() => renameSync(path, target));
  return failure === null ? { target } : { failure };
}

/** One `entry` of the folder `whole`: removed, or counted as what waits or stays. */
function takeEntry(whole: Whole, entry: Entry): void {
  const child = join(whole.path, entry.name);
  if (entry.isDirectory()) return noteDirectory(whole.pass, child);
  whole.sample.see(child);
  whole.pass.options.pace.looked();
  const fate = fateOf(whole, child);
  whole.fates.set(fate, (whole.fates.get(fate) ?? 0) + 1);
}

/** Removes `child` when the run takes its folder `whole`, and says what became of it. */
function fateOf(whole: Whole, child: string): Fate {
  const { pass, path, inPile, taken } = whole;
  if (taken && mayGo(pass, whole)) return removeEntry(pass, path, child) ? "removed" : "left";
  return inPile && !pass.options.mayClearPile() ? "waiting" : "left";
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
function failureOf(act: () => void): string | null {
  try {
    act();
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}
