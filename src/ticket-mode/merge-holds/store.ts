/**
 * The holds the board placed on pull requests (HEY-305), kept in `merge-holds.json` in its state directory, so a restart still lifts them.
 *
 * @module
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Holds } from "./decide.ts";

/** Where the record is, in the board's state at `stateDir`. */
export const mergeHoldsPath = (stateDir: string): string => join(stateDir, "tickets", "merge-holds.json");

/** The record in `stateDir`: empty when there is none yet. THROWS when it is there and cannot be read, so nothing is written over it. */
export function readHolds(stateDir: string): Holds {
  try {
    return JSON.parse(readFileSync(mergeHoldsPath(stateDir), "utf8")) as Holds;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw err;
  }
}

/** Write `holds` as the record in `stateDir`, whole, through a temporary file renamed over the last one. */
export function writeHolds(stateDir: string, holds: Holds): void {
  const path = mergeHoldsPath(stateDir);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(holds, null, 1));
  renameSync(`${path}.tmp`, path);
}
