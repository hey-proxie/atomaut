/**
 * The held pull requests and what each waits for (HEY-679), in `held-pulls.json` in the board's state directory, which `GET /api/pulls/held` serves.
 *
 * @module
 */
import { join } from "node:path";

import { forgetIfLost, readKept, writeKept } from "../../lib/state-files/kept-writes.ts";
import type { HeldRecord } from "./index.types.ts";

const BEHIND = new Set<string>();

/** Say that the record in `stateDirectory` no longer tells what is held now: the board could not work that out, or could not write it. */
export const fallBehind = (stateDirectory: string): void => { BEHIND.add(stateDirectory); };

/** Say that the record in `stateDirectory` tells what is held again. */
export const catchUp = (stateDirectory: string): void => { BEHIND.delete(stateDirectory); };

/** Whether the record in `stateDirectory` may not tell what is held now. */
export const isBehind = (stateDirectory: string): boolean => BEHIND.has(stateDirectory);

/** Where the record is, in the board's state at `stateDirectory`. */
export const heldPullsPath = (stateDirectory: string): string => join(stateDirectory, "tickets", "held-pulls.json");

/** The record in `stateDirectory`: empty when there is none yet. THROWS when it is there and cannot be read. */
export function readHeld(stateDirectory: string): HeldRecord {
  return JSON.parse(readKept(heldPullsPath(stateDirectory)) ?? "{}") as HeldRecord;
}

/** Write `held` as the record in `stateDirectory`, whole. */
export function writeHeld(stateDirectory: string, held: HeldRecord): void {
  const path = heldPullsPath(stateDirectory);
  void writeKept(path, JSON.stringify(held, null, 1));
  forgetIfLost(path, () => { fallBehind(stateDirectory); });
}
