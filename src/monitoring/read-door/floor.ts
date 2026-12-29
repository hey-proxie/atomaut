/**
 * The floor: the earliest time a log read reaches, which is when the door was first installed (HEY-592). Lines stored before it may hold a saved secret that no pattern knows (HEY-591).
 * @module
 */
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const FLOOR_FILE = "read-door.since";

/** Writes `now` as the floor of the door in `directory`, unless there is one: a later update never moves it. A file that holds no time is written again, which only shortens what is read. */
export function writeFloor(directory: string, now: number = Date.now()): void {
  if (floorOf(directory) !== null) return;
  const file = join(directory, FLOOR_FILE);
  writeFileSync(`${file}.new`, `${new Date(now).toISOString()}\n`);
  renameSync(`${file}.new`, file);
}

/** The floor in `directory` in milliseconds since the epoch, or null when the file is missing or holds no time. */
export function floorOf(directory: string): number | null {
  try {
    return timeOf(readFileSync(join(directory, FLOOR_FILE), "utf8").trim());
  } catch {
    return null;
  }
}

/** The time `text` holds, or null unless it is the whole time as it was written: a part of one would read as an earlier floor. */
function timeOf(text: string): number | null {
  const at = Date.parse(text);
  return Number.isNaN(at) || new Date(at).toISOString() !== text ? null : at;
}
