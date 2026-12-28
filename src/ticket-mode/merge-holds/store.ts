/**
 * The holds the board placed on pull requests (HEY-305), kept in `merge-holds.json` in its state directory, so a restart still lifts them.
 *
 * @module
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { Unreadable } from "../../lib/unreadable.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { Holds } from "./decide.types.ts";
import type { HoldsChange } from "./store.types.ts";

/** Where the record is, in the board's state at `stateDirectory`. */
export const mergeHoldsPath = (stateDirectory: string): string => join(stateDirectory, "tickets", "merge-holds.json");

/** Whether the board holds the pull request at `url`, for a round or a person, by the record in `stateDirectory`, or that the record cannot be read, so no other reason may lift the label. */
export function boardHoldOn(stateDirectory: string, url: string): boolean | Unreadable {
  const held = recordedHolds(stateDirectory);
  return held === null ? { unreadable: "the record of held pull requests cannot be read" } : held[url] !== undefined;
}

/** The record in `stateDirectory`, or null, said on the log, when it cannot be read: then no hold is placed or lifted. */
export function recordedHolds(stateDirectory: string): Holds | null {
  try {
    return readHolds(stateDirectory);
  } catch (error) {
    log(`the record of held pull requests could not be read, so no hold was placed or lifted: ${messageOf(error)}`);
    return null;
  }
}

/** Write `change` of the record in `stateDirectory` as it is now, so a writer that waited on the code host writes over nothing recorded meanwhile. THROWS when the record cannot be read or written. */
export function amendHolds(stateDirectory: string, change: HoldsChange): void {
  writeHolds(stateDirectory, change(readHolds(stateDirectory)));
}

/** The record in `stateDirectory`: empty when there is none yet. THROWS when it is there and cannot be read, so nothing is written over it. */
export function readHolds(stateDirectory: string): Holds {
  try {
    return JSON.parse(readFileSync(mergeHoldsPath(stateDirectory), "utf8")) as Holds;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

/** Write `holds` as the record in `stateDirectory`, whole, through a temporary file renamed over the last one. */
export function writeHolds(stateDirectory: string, holds: Holds): void {
  const path = mergeHoldsPath(stateDirectory);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(holds, null, 1));
  renameSync(`${path}.tmp`, path);
}

/** `holds` without the one on `url`. */
export function without(holds: Holds, url: string): Holds {
  return Object.fromEntries(Object.entries(holds).filter(([each]) => each !== url));
}
