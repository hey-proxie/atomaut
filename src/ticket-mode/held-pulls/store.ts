/**
 * The held pull requests and what each waits for (HEY-679), in `held-pulls.json` in the board's state directory, which `GET /api/pulls/held` serves.
 *
 * @module
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { HeldRecord } from "./index.types.ts";

/** Where the record is, in the board's state at `stateDirectory`. */
export const heldPullsPath = (stateDirectory: string): string => join(stateDirectory, "tickets", "held-pulls.json");

/** The record in `stateDirectory`: empty when there is none yet. THROWS when it is there and cannot be read. */
export function readHeld(stateDirectory: string): HeldRecord {
  try {
    return JSON.parse(readFileSync(heldPullsPath(stateDirectory), "utf8")) as HeldRecord;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

/** Write `held` as the record in `stateDirectory`, whole, through a temporary file renamed over the last one. */
export function writeHeld(stateDirectory: string, held: HeldRecord): void {
  const path = heldPullsPath(stateDirectory);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(held, null, 1));
  renameSync(`${path}.tmp`, path);
}
