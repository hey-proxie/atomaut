// @ts-check
/**
 * A used version's folder, in which each entry goes by its own age (HEY-320).
 * @module
 */
import { type Stats } from "node:fs";
import { basename, join } from "node:path";

import { statOrNull } from "./cache-root.ts";
import { oneEntry } from "./figures.ts";
import { didRemoveEntry, eachEntry, noteDirectory } from "./pass.ts";
import type { Entry, Pass, SweepOptions } from "./pass.types.ts";

/** An entry neither written nor read for this long goes. */
export const ENTRY_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Takes the old entries of `folder` in the `pass`. */
export function takeByAge(pass: Pass, folder: string): void {
  const before = pass.tally.figure("removed").entries;
  eachEntry(pass, folder, (entry) => takeEntry(pass, folder, entry));
  pass.tally.folder(`${basename(folder)}: kept, ${pass.tally.figure("removed").entries - before} old entries removed`);
}

/** One `entry` of `folder` in the `pass`. A link is aged and unlinked as itself. */
function takeEntry(pass: Pass, folder: string, entry: Entry): void {
  const path = join(folder, entry.name);
  if (entry.isDirectory()) return noteDirectory(pass, path);
  const info = statOrNull(path);
  if (info === null) return;
  pass.options.pace.looked();
  const fate = fateOf(pass.options, info);
  const outcome = fate === "go" ? (didRemoveEntry(pass, folder, path) ? "removed" : "left") : fate;
  pass.tally.add(outcome, oneEntry(info));
}

/** What the run of `options` does with an entry of `info`, by its age and whether it is of the pile. */
function fateOf(options: SweepOptions, info: Stats): "left" | "waiting" | "go" {
  const { now, readsRecorded, pileBefore, mayClearPile, mode } = options;
  const used = readsRecorded ? Math.max(info.mtimeMs, info.atimeMs) : info.mtimeMs;
  if (now - used < ENTRY_AGE_MS) return "left";
  if (info.mtimeMs < pileBefore && !mayClearPile()) return "waiting";
  return mode === "pass" ? "go" : "left";
}
