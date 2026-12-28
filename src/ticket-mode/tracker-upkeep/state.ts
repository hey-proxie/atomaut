// @ts-check
/**
 * The tracker upkeep's record (A11-535): `tracker-upkeep.json` in the board's state directory. It holds the last count of the tickets the tracker holds against its plan's limit, when the last archive pass ran, and the
 * tracker's refusal of a new ticket, until a count reads below the limit or a ticket is filed. Written whole, beside the old file, then renamed over it.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { Split, TrackerUpkeep } from "./index.types.ts";
import type { ClosedAt, Refusal, UpkeepChange } from "./state.types.ts";
/** The record before anything was counted, archived or refused. */
export const NO_UPKEEP: TrackerUpkeep = Object.freeze({ countedAt: null, active: null, limit: null, archivedAt: null });

/** The file the record is kept in, in the board's state directory `stateDirectory`. */
export const trackerUpkeepPath = (stateDirectory: string): string => join(stateDirectory, "tracker-upkeep.json");

/**
 * Read the record in `stateDirectory`, give it to `change`, and write back what `change` answers, with nothing awaited in between, so a refusal the write route records and a count the sweep records do not lose each other.
 * Returns the record as it now is.
 */
export function changeUpkeep(stateDirectory: string, change: UpkeepChange): TrackerUpkeep {
  const after = change(loadUpkeep(stateDirectory));
  saveUpkeep(stateDirectory, after);
  return after;
}

/** The record in `stateDirectory`'s {@link ClosedAt} of the tickets the board archived lately, none before the first archive. THROWS as {@link loadUpkeep} does. */
export const recentlyArchivedIn = (stateDirectory: string): ClosedAt => loadUpkeep(stateDirectory).recentlyArchived ?? {};

/** The record in `stateDirectory`, or {@link NO_UPKEEP} when there is none. A file that cannot be read THROWS: read as empty, a refusal in it would be lost, and the board would say nothing needs attention. */
export function loadUpkeep(stateDirectory: string): TrackerUpkeep {
  const path = trackerUpkeepPath(stateDirectory);
  if (!existsSync(path)) return NO_UPKEEP;
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isUpkeep(parsed)) throw new Error(`${path} is not a record of the tracker's upkeep`);
  return parsed;
}

/** Replace the record in `stateDirectory` with `upkeep`: written beside the old file, then renamed over it. */
export function saveUpkeep(stateDirectory: string, upkeep: TrackerUpkeep): void {
  const path = trackerUpkeepPath(stateDirectory);
  const next = `${path}.next`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(next, `${JSON.stringify(upkeep, null, 2)}\n`);
  renameSync(next, path);
}

/** Whether `value` is what {@link saveUpkeep} writes. PURE. */
function isUpkeep(value: unknown): value is TrackerUpkeep {
  if (typeof value !== "object" || value === null) return false;
  const { countedAt, active, limit, archivedAt, refused, markPass, lastArchived, split, queued, recentlyArchived } = value as Record<string, unknown>;
  if (![lastArchived, queued].every(isAbsentOrNumber) || !(split === undefined || isSplit(split))) return false;
  if (!(recentlyArchived === undefined || isClosedAt(recentlyArchived))) return false;
  return [countedAt, active, limit, archivedAt].every(isNumberOrNull) && (refused === undefined || isRefusal(refused)) && (markPass === undefined || (["due", "done"] as readonly unknown[]).includes(markPass));
}

/** Whether `value` is a {@link ClosedAt}. PURE. */
const isClosedAt = (value: unknown): value is ClosedAt => typeof value === "object" && value !== null && Object.values(value).every((each) => typeof each === "number");

/** Whether `value` is a {@link Split}. PURE. */
const isSplit = (value: unknown): value is Split => typeof value === "object" && value !== null
  && [(value as Split).open, (value as Split).closed, (value as Split).kept].every((each) => typeof each === "number");

/** Whether `value` is a number or not there at all. PURE. */
const isAbsentOrNumber = (value: unknown): boolean => value === undefined || typeof value === "number";

/** Whether `value` is a number or null. PURE. */
const isNumberOrNull = (value: unknown): boolean => value === null || typeof value === "number";

/** Whether `value` is a {@link Refusal}. PURE. */
const isRefusal = (value: unknown): value is Refusal => typeof value === "object" && value !== null
  && typeof (value as Refusal).at === "number" && typeof (value as Refusal).message === "string";
