/**
 * The floor: the earliest time a log read reaches, which is when the door was first installed (HEY-592). Lines stored before it may hold a saved secret that no pattern knows (HEY-591).
 * @module
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const FLOOR_FILE = "read-door.since";

/** Writes `now` as the floor of the door in `directory`, unless there is one: a later update never moves it. */
export function writeFloor(directory: string, now: number = Date.now()): void {
  const file = join(directory, FLOOR_FILE);
  if (!existsSync(file)) writeFileSync(file, `${new Date(now).toISOString()}\n`);
}

/** The floor in `directory` in milliseconds since the epoch, or null when the file is missing or holds no time. */
export function floorOf(directory: string): number | null {
  try {
    const at = Date.parse(readFileSync(join(directory, FLOOR_FILE), "utf8").trim());
    return Number.isNaN(at) ? null : at;
  } catch {
    return null;
  }
}
