/**
 * The holds the board placed on pull requests (HEY-305), kept in `merge-holds.json` in its state directory, so a restart still lifts them.
 *
 * @module
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { log, messageOf } from "../pool/pool-state.ts";
import type { Holds } from "./decide.ts";

/** Where the record is, in the board's state at `stateDir`. */
export const mergeHoldsPath = (stateDir: string): string => join(stateDir, "tickets", "merge-holds.json");

/** Whether the board holds the pull request at `url`, for a round or a person, by the record in `stateDir`, or null when the record cannot be read, so no other reason may lift the label. */
export function isHeld(stateDir: string, url: string): boolean | null {
  const held = recordedHolds(stateDir);
  return held === null ? null : held[url] !== undefined;
}

/** The record in `stateDir`, or null, said on the log, when it cannot be read: then no hold is placed or lifted. */
export function recordedHolds(stateDir: string): Holds | null {
  try {
    return readHolds(stateDir);
  } catch (err) {
    log(`the record of held pull requests could not be read, so no hold was placed or lifted: ${messageOf(err)}`);
    return null;
  }
}

/** Write `change` of the record in `stateDir` as it is now, so a writer that waited on the code host writes over nothing recorded meanwhile. THROWS when the record cannot be read or written. */
export function amendHolds(stateDir: string, change: (holds: Holds) => Holds): void {
  writeHolds(stateDir, change(readHolds(stateDir)));
}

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

/** `holds` without the one on `url`. */
export function without(holds: Holds, url: string): Holds {
  return Object.fromEntries(Object.entries(holds).filter(([each]) => each !== url));
}
