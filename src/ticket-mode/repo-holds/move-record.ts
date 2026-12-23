// @ts-check
/**
 * HEY-318: the moves under way, `moved-tickets.json` in the state directory, keyed by ticket.
 *
 * The record is what lets the same call again finish a move without filing the ticket twice, also once the run that carried it (`Entry.refiled`) is removed. A file that cannot be read THROWS: read as empty, it would file again what
 * the other board already holds. It is the board's to write, and the ticket hook refuses a run that names it.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { withoutKeys } from "../../lib/without-keys.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** The record's file name. */
export const MOVED_TICKETS_FILE = "moved-tickets.json";

/** What the owning board filed for a ticket, and the steps done here since. */
export type Refiled = NonNullable<Entry["refiled"]>;

/** The moves under way, by the ticket's key here. */
type Records = Readonly<Record<string, Refiled>>;

/**
 * The move of `key` under way in `stateDir`, or undefined when there is none.
 *
 * @param stateDir the board's state directory
 * @param key the ticket's key
 */
export function moveRecordOf(stateDir: string, key: string): Refiled | undefined {
  const records = loadRecords(stateDir);
  return Object.hasOwn(records, key) ? records[key] : undefined;
}

/**
 * Every move under way in `stateDir`, with the ticket's key here.
 *
 * @param stateDir the board's state directory
 */
export const moveRecords = (stateDir: string): readonly (readonly [string, Refiled])[] => Object.entries(loadRecords(stateDir));

/**
 * Write the move of `key` under way.
 *
 * @param stateDir the board's state directory
 * @param key the ticket's key
 * @param refiled what the owning board filed, and the steps done
 */
export function saveMoveRecord(stateDir: string, key: string, refiled: Refiled): void {
  saveRecords(stateDir, { ...loadRecords(stateDir), [key]: refiled });
}

/**
 * Forget the move of `key`, once it is complete. Nothing is written when there is no record of it.
 *
 * @param stateDir the board's state directory
 * @param key the ticket's key
 */
export function dropMoveRecord(stateDir: string, key: string): void {
  const records = loadRecords(stateDir);
  if (Object.hasOwn(records, key)) saveRecords(stateDir, withoutKeys(records, key));
}

/**
 * Every move under way, none for a missing file.
 *
 * @param stateDir the board's state directory
 */
function loadRecords(stateDir: string): Records {
  const path = join(stateDir, MOVED_TICKETS_FILE);
  if (!existsSync(path)) return {};
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isRecords(parsed)) throw new Error(`${path} is not the board's record of moved tickets`);
  return parsed;
}

/**
 * Write the records: to a temporary file beside the file, then renamed over it.
 *
 * @param stateDir the board's state directory
 * @param records the moves under way
 */
function saveRecords(stateDir: string, records: Records): void {
  const path = join(stateDir, MOVED_TICKETS_FILE);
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
