// @ts-check
/**
 * HEY-318: the moves under way, `moved-tickets.json` in the state directory, keyed by ticket.
 *
 * The record is what lets the same call again finish a move without filing the ticket twice, also once the run that carried it (`Entry.refiled`) is removed. A file that cannot be read THROWS: read as empty, it would file again what
 * the other board already holds. It is the board's to write, and the ticket hook refuses a run that names it.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { Records, Refiled } from "./move-record.types.ts";

/** The record's file name. */
export const MOVED_TICKETS_FILE = "moved-tickets.json";

/**
 * The move of `key` under way in `stateDirectory`, or undefined when there is none.
 *
 * @param stateDirectory the board's state directory
 * @param key the ticket's key
 */
export function moveRecordOf(stateDirectory: string, key: string): Refiled | undefined {
  const records = loadRecords(stateDirectory);
  return Object.hasOwn(records, key) ? records[key] : undefined;
}

/**
 * Every move under way in `stateDirectory`, with the ticket's key here.
 *
 * @param stateDirectory the board's state directory
 */
export const moveRecords = (stateDirectory: string): readonly (readonly [string, Refiled])[] => Object.entries(loadRecords(stateDirectory));

/**
 * Write the move of `key` under way.
 *
 * @param stateDirectory the board's state directory
 * @param key the ticket's key
 * @param refiled what the owning board filed, and the steps done
 */
export function saveMoveRecord(stateDirectory: string, key: string, refiled: Refiled): void {
  saveRecords(stateDirectory, { ...loadRecords(stateDirectory), [key]: refiled });
}

/**
 * Forget the move of `key`, once it is complete. Nothing is written when there is no record of it.
 *
 * @param stateDirectory the board's state directory
 * @param key the ticket's key
 */
export function dropMoveRecord(stateDirectory: string, key: string): void {
  const records = loadRecords(stateDirectory);
  if (Object.hasOwn(records, key)) saveRecords(stateDirectory, withoutKeys(records, key));
}

/**
 * Every move under way, none for a missing file.
 *
 * @param stateDirectory the board's state directory
 */
function loadRecords(stateDirectory: string): Records {
  const path = join(stateDirectory, MOVED_TICKETS_FILE);
  if (!existsSync(path)) return {};
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isRecords(parsed)) throw new Error(`${path} is not the board's record of moved tickets`);
  return parsed;
}

/**
 * Write the records: to a temporary file beside the file, then renamed over it.
 *
 * @param stateDirectory the board's state directory
 * @param records the moves under way
 */
function saveRecords(stateDirectory: string, records: Records): void {
  const path = join(stateDirectory, MOVED_TICKETS_FILE);
  const next = `${path}.next`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(next, `${JSON.stringify(records, null, 2)}\n`);
  renameSync(next, path);
}

/**
 * Whether `value` is an object. PURE.
 *
 * @param value what was read
 */
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Whether `value` is what {@link saveRecords} writes. PURE.
 *
 * @param value what was read
 */
const isRecords = (value: unknown): value is Records =>
  isObject(value) && Object.values(value).every((each) => isObject(each) && ["key", "url", "board", "repo", "movedTo"].every((field) => typeof each[field] === "string"));
