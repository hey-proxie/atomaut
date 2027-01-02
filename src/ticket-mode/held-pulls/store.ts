/**
 * The held pull requests and what each waits for (HEY-679), in `held-pulls.json` in the board's state directory, which `GET /api/pulls/held` serves.
 *
 * @module
 */
import { join } from "node:path";

import { readKept, writeKept } from "../../lib/state-files/kept-writes.ts";
import type { HeldRecord } from "./index.types.ts";

/** Where the record is, in the board's state at `stateDirectory`. */
export const heldPullsPath = (stateDirectory: string): string => join(stateDirectory, "tickets", "held-pulls.json");

/** The record in `stateDirectory`: empty when there is none yet. THROWS when it is there and cannot be read. */
export function readHeld(stateDirectory: string): HeldRecord {
  return JSON.parse(readKept(heldPullsPath(stateDirectory)) ?? "{}") as HeldRecord;
}

/** Write `held` as the record in `stateDirectory`, whole. */
export function writeHeld(stateDirectory: string, held: HeldRecord): void {
  void writeKept(heldPullsPath(stateDirectory), JSON.stringify(held, null, 1));
}
