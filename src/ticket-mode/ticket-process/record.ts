// @ts-check
/**
 * The files of a ticket process (HEY-261): a named, long-running process owned by a TICKET and not by its session. They are in `<stateDirectory>/tickets/<KEY>/processes/<name>/`, where the next session of the ticket and a restarted board find them.
 *
 * WHO WRITES WHAT: `spec.json` is the command's (`atomaut process`), `state.json` the supervisor's, and the command's as it starts and stops one, `output.log` the supervisor's, and `board.json` the board's alone. Each JSON file is written
 * whole and renamed into place, so no reader sees half of one. No variable's VALUE is ever in them, only the names.
 *
 * WHAT CANNOT BE READ IS NOT EMPTY. A folder or a file that is not there holds no process; one that is there and cannot be read, or is not what was written, throws {@link UnreadableRecordError}. Taken for no record, it would have the board stop
 * a live process as one nobody owns, or leave it without a word.
 */
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { attempt, attemptAsync, messageOf } from "../../lib/attempt.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { runUnitName } from "../run-scope/scope.ts";
import type { AllRecords, AsyncReading, BoardNote, LiveStatus, ProcessRecord, ProcessSpec, ProcessState, ProcessStatus, Reading } from "./record.types.ts";

/** A ticket's processes are on the disk and cannot be read. The message names the path and says why. */
export class UnreadableRecordError extends Error {
  constructor(path: string, why: string, options?: ErrorOptions) {
    super(`${path} cannot be read: ${why}`, options);
    this.name = "UnreadableRecordError";
  }
}

const SPEC = "spec.json";
const STATE = "state.json";
const NOTE = "board.json";

/** The file a process's output is in, and the one it is moved to when it is full or the name is used again. */
export const LOG_FILE = "output.log";
export const OLD_LOG_FILE = "output.log.1";

/** The names a process may have. */
export const PROCESS_NAME = /^[a-z0-9][a-z0-9-]{0,30}$/;

/** The unit of a ticket process: its ticket, as `runUnitName` spells one, and its name. */
export const TICKET_UNIT = /^atomaut-ticket-([^-]+)-([a-z0-9][a-z0-9-]{0,30})\.service$/;

const RUN_UNIT_PREFIX = runUnitName("");

/** How a unit's name spells the ticket `key`. PURE. */
export const unitKeyOf = (key: string): string => runUnitName(key).slice(RUN_UNIT_PREFIX.length);

/** The unit of the process `name` of the ticket `key`. PURE. */
export const processUnit = (key: string, name: string): string => `atomaut-ticket-${unitKeyOf(key)}-${name}.service`;

/** The folder of every ticket's files under `stateDirectory`. */
const ticketsDirectory = (stateDirectory: string): string => join(stateDirectory, "tickets");

/** The folder of the ticket `key`'s files under `stateDirectory`. */
export const ticketFilesDirectory = (stateDirectory: string, key: string): string => join(ticketsDirectory(stateDirectory), key);

/** The folder of the process `name` of the ticket whose files are in `ticketDirectory`. */
export const processDirectory = (ticketDirectory: string, name: string): string => join(ticketDirectory, "processes", name);

/** Whether a process in `status` should have a live unit. PURE. */
export const isLiveStatus = (status: ProcessStatus): status is LiveStatus => LIVE_STATUSES.has(status);

/** The statuses a process has while it lives. */
const LIVE_STATUSES: ReadonlySet<ProcessStatus> = new Set(["starting", "running", "retrying"]);

export const writeSpec = (directory: string, spec: ProcessSpec): void => writeJson(directory, SPEC, spec);
export const writeState = (directory: string, state: ProcessState): void => writeJson(directory, STATE, state);
export const writeNote = (directory: string, note: BoardNote): void => writeJson(directory, NOTE, note);

/** Write `detail` to the state in `directory` of the start that `begun` names, its status as it stands; nothing when the name was started again since. THROWS as {@link readState} and {@link writeState} do. */
export function writeKill(directory: string, begun: number, detail: string): void {
  const held = readState(directory);
  if (held?.begun === begun) writeState(directory, { ...held, detail });
}

/** The processes of the ticket `key` whose files are in `ticketDirectory`, by name. THROWS {@link UnreadableRecordError}. */
export const recordsOf = (ticketDirectory: string, key: string): ProcessRecord[] =>
  foldersIn(join(ticketDirectory, "processes")).toSorted(compareCodeUnits).flatMap((name) => readRecord(ticketDirectory, key, name) ?? []);

/** The tickets that have a folder under `stateDirectory`. THROWS {@link UnreadableRecordError}. */
export const ticketKeysIn = (stateDirectory: string): string[] => foldersIn(ticketsDirectory(stateDirectory));

/** The processes of every ticket under `stateDirectory`. One ticket that cannot be read does not hide the others. THROWS {@link UnreadableRecordError} when the tickets themselves cannot be listed. */
export function allRecords(stateDirectory: string): AllRecords {
  const reads = ticketKeysIn(stateDirectory).map((key) => ({ key, read: attempt(() => recordsOf(ticketFilesDirectory(stateDirectory, key), key)) }));
  return {
    records: reads.flatMap(({ read }) => (read.ok ? read.value : [])),
    unreadable: new Map(reads.flatMap(({ key, read }) => (read.ok ? [] : [[key, messageOf(read.error)] as const]))),
  };
}

/** {@link allRecords} of `stateDirectory` with every read off the calling thread, for the board's pass (HEY-490): it lists and reads the same, in the same order. */
export async function allRecordsAsync(stateDirectory: string): Promise<AllRecords> {
  const keys = await foldersInAsync(ticketsDirectory(stateDirectory));
  const records: ProcessRecord[] = [];
  const unreadable = new Map<string, string>();
  for (const key of keys) {
    const read = await attemptAsync(() => recordsOfAsync(ticketFilesDirectory(stateDirectory, key), key));
    if (read.ok) records.push(...read.value);
    else unreadable.set(key, messageOf(read.error));
  }
  return { records, unreadable };
}

async function recordsOfAsync(ticketDirectory: string, key: string): Promise<ProcessRecord[]> {
  const found: ProcessRecord[] = [];
  const names = await foldersInAsync(join(ticketDirectory, "processes"));
  for (const name of names.toSorted(compareCodeUnits)) found.push(...(await recordIn(processDirectory(ticketDirectory, name), key)));
  return found;
}

async function recordIn(directory: string, key: string): Promise<ProcessRecord[]> {
  const spec = checkedSpec(directory, await readJsonAsync<ProcessSpec>(directory, SPEC));
  const state = checkedState(directory, await readJsonAsync<ProcessState>(directory, STATE));
  return spec === null || state === null ? [] : [{ key, dir: directory, spec, state, note: await readJsonAsync<BoardNote>(directory, NOTE) }];
}

async function foldersInAsync(path: string): Promise<string[]> {
  const entries = await unlessAbsentAsync(path, () => readdir(path, { withFileTypes: true }));
  return (entries ?? []).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
}

async function readJsonAsync<T>(directory: string, name: string): Promise<T | null> {
  const path = join(directory, name);
  const text = await unlessAbsentAsync(path, () => readFile(path, "utf8"));
  return text === null ? null : objectIn<T>(path, text);
}

async function unlessAbsentAsync<T>(path: string, read: AsyncReading<T>): Promise<T | null> {
  const done = await attemptAsync(read);
  if (done.ok) return done.value;
  return absentOrThrow(path, done.error);
}

/** The process `name` of the ticket `key` whose files are in `ticketDirectory`, or null when there is none. THROWS {@link UnreadableRecordError}. */
export function readRecord(ticketDirectory: string, key: string, name: string): ProcessRecord | null {
  const directory = processDirectory(ticketDirectory, name);
  const spec = readSpec(directory);
  const state = readState(directory);
  return spec === null || state === null ? null : { key, dir: directory, spec, state, note: readJson<BoardNote>(directory, NOTE) };
}

/** The spec in the folder `directory`, or null when it holds none. THROWS {@link UnreadableRecordError}. */
export const readSpec = (directory: string): ProcessSpec | null => checkedSpec(directory, readJson<ProcessSpec>(directory, SPEC));

function checkedSpec(directory: string, spec: ProcessSpec | null): ProcessSpec | null {
  if (spec === null) return null;
  const isWhole = PROCESS_NAME.test(spec.name) && [spec.command, spec.ports, spec.env].every(Array.isArray) && Number.isFinite(spec.deadline);
  if (!isWhole) throw new UnreadableRecordError(join(directory, SPEC), "it is not the spec of a process");
  return spec;
}

/** The state in the folder `directory`, or null when it holds none. THROWS {@link UnreadableRecordError}. */
export const readState = (directory: string): ProcessState | null => checkedState(directory, readJson<ProcessState>(directory, STATE));

function checkedState(directory: string, state: ProcessState | null): ProcessState | null {
  if (state !== null && !(typeof state.status === "string" && Number.isFinite(state.begun))) throw new UnreadableRecordError(join(directory, STATE), "it is not the state of a process");
  return state;
}

/** The JSON object in the file `name` of the folder `directory`, or null when it is not there. THROWS {@link UnreadableRecordError}. */
function readJson<T>(directory: string, name: string): T | null {
  const path = join(directory, name);
  const text = readUnlessAbsent(path, () => readFileSync(path, "utf8"));
  return text === null ? null : objectIn<T>(path, text);
}

function objectIn<T>(path: string, text: string): T {
  const parsed = attempt(() => JSON.parse(text) as T | null);
  if (parsed.ok && parsed.value !== null && typeof parsed.value === "object") return parsed.value;
  throw new UnreadableRecordError(path, "it does not hold a JSON object");
}

/** Write `value` as the JSON file `name` of the folder `directory`, whole or not at all. */
function writeJson(directory: string, name: string, value: unknown): void {
  mkdirSync(directory, { recursive: true });
  const partial = join(directory, `.${name}.${process.pid}`);
  writeFileSync(partial, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(partial, join(directory, name));
}

/** The names of the folders in `path`; none when it is not there. THROWS {@link UnreadableRecordError}. */
const foldersIn = (path: string): string[] => readUnlessAbsent(path, () => readdirSync(path, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)) ?? [];

/** What `read` gives of `path`, or null when nothing is there. THROWS {@link UnreadableRecordError} for every other failure. */
function readUnlessAbsent<T>(path: string, read: Reading<T>): T | null {
  const done = attempt(read);
  if (done.ok) return done.value;
  return absentOrThrow(path, done.error);
}

function absentOrThrow(path: string, error: unknown): null {
  if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
  throw new UnreadableRecordError(path, messageOf(error));
}
