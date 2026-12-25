// @ts-check
/**
 * The files of a ticket process (HEY-261): a named, long-running process owned by a TICKET and not by its session. They are in `<stateDir>/tickets/<KEY>/processes/<name>/`, where the next session of the ticket and a restarted board find them.
 *
 * WHO WRITES WHAT: `spec.json` is the command's (`atomaut process`), `state.json` the supervisor's, and the command's as it starts and stops one, `output.log` the supervisor's, and `board.json` the board's alone. Each JSON file is written
 * whole and renamed into place, so no reader sees half of one. No variable's VALUE is ever in them, only the names.
 *
 * WHAT CANNOT BE READ IS NOT EMPTY. A folder or a file that is not there holds no process; one that is there and cannot be read, or is not what was written, throws {@link UnreadableRecord}. Taken for no record, it would have the board stop
 * a live process as one nobody owns, or leave it without a word.
 */
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { attempt, messageOf } from "../../lib/attempt.ts";
import type { TicketProcessStep } from "../queue/run-log.types.ts";
import { runUnitName } from "../run-scope/scope.ts";

/** What was asked for: the command and where it runs, its ports, its health address, the names of the variables it is given, and when it must end. */
export type ProcessSpec = Readonly<{
  name: string;
  command: readonly string[];
  dir: string;
  ports: readonly number[];
  health: string | null;
  env: readonly string[];
  limit: string;
  startedAt: number;
  deadline: number;
}>;

/** How a process is: the first three while it lives, the others once it has ended. */
export type ProcessStatus = "starting" | "running" | "retrying" | "stopped" | "ended" | "failed" | "limit";

/** Its state now. `begun` is when its unit was last started, and tells one start of a name from the next. `detail` says why, and is empty when there is nothing to say. */
export type ProcessState = Readonly<{ status: ProcessStatus; begun: number; at: number; failures: number; detail: string }>;

/** What the board last logged of a process: which start of it, and which step. */
export type BoardNote = Readonly<{ begun: number; step: TicketProcessStep }>;

/** One process as its files hold it, with the ticket it belongs to and its folder. */
export type ProcessRecord = Readonly<{ key: string; dir: string; spec: ProcessSpec; state: ProcessState; note: BoardNote | null }>;

/** A ticket's processes are on the disk and cannot be read. The message names the path and says why. */
export class UnreadableRecord extends Error {
  constructor(path: string, why: string) {
    super(`${path} cannot be read: ${why}`);
    this.name = "UnreadableRecord";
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

/** The folder of every ticket's files under `stateDir`. */
const ticketsDir = (stateDir: string): string => join(stateDir, "tickets");

/** The folder of the ticket `key`'s files under `stateDir`. */
export const ticketFilesDir = (stateDir: string, key: string): string => join(ticketsDir(stateDir), key);

/** The folder of the process `name` of the ticket whose files are in `ticketDir`. */
export const processDir = (ticketDir: string, name: string): string => join(ticketDir, "processes", name);

/** Whether a process in `status` should have a live unit. PURE. */
export const isLiveStatus = (status: ProcessStatus): boolean => status === "starting" || status === "running" || status === "retrying";

export const writeSpec = (dir: string, spec: ProcessSpec): void => writeJson(dir, SPEC, spec);
export const writeState = (dir: string, state: ProcessState): void => writeJson(dir, STATE, state);
export const writeNote = (dir: string, note: BoardNote): void => writeJson(dir, NOTE, note);

/** The processes of the ticket `key` whose files are in `ticketDir`, by name. THROWS {@link UnreadableRecord}. */
export const recordsOf = (ticketDir: string, key: string): ProcessRecord[] =>
  foldersIn(join(ticketDir, "processes")).sort().flatMap((name) => readRecord(ticketDir, key, name) ?? []);

/** The tickets that have a folder under `stateDir`. THROWS {@link UnreadableRecord}. */
export const ticketKeysIn = (stateDir: string): string[] => foldersIn(ticketsDir(stateDir));

/** What was read of every ticket's processes: the records, and why those of a ticket could not be read, by its key. */
export type AllRecords = Readonly<{ records: readonly ProcessRecord[]; unreadable: ReadonlyMap<string, string> }>;

/** The processes of every ticket under `stateDir`. One ticket that cannot be read does not hide the others. THROWS {@link UnreadableRecord} when the tickets themselves cannot be listed. */
export function allRecords(stateDir: string): AllRecords {
  const reads = ticketKeysIn(stateDir).map((key) => ({ key, read: attempt(() => recordsOf(ticketFilesDir(stateDir, key), key)) }));
  return {
    records: reads.flatMap(({ read }) => (read.ok ? read.value : [])),
    unreadable: new Map(reads.flatMap(({ key, read }) => (read.ok ? [] : [[key, messageOf(read.error)] as const]))),
  };
}

/** The process `name` of the ticket `key` whose files are in `ticketDir`, or null when there is none. THROWS {@link UnreadableRecord}. */
export function readRecord(ticketDir: string, key: string, name: string): ProcessRecord | null {
  const dir = processDir(ticketDir, name);
  const spec = readSpec(dir);
  const state = readState(dir);
  return spec === null || state === null ? null : { key, dir, spec, state, note: readJson<BoardNote>(dir, NOTE) };
}

/** The spec in the folder `dir`, or null when it holds none. THROWS {@link UnreadableRecord}. */
export function readSpec(dir: string): ProcessSpec | null {
  const spec = readJson<ProcessSpec>(dir, SPEC);
  if (spec === null) return null;
  const isWhole = PROCESS_NAME.test(spec.name) && [spec.command, spec.ports, spec.env].every(Array.isArray) && Number.isFinite(spec.deadline);
  if (!isWhole) throw new UnreadableRecord(join(dir, SPEC), "it is not the spec of a process");
  return spec;
}

/** The state in the folder `dir`, or null when it holds none. THROWS {@link UnreadableRecord}. */
export function readState(dir: string): ProcessState | null {
  const state = readJson<ProcessState>(dir, STATE);
  if (state !== null && !(typeof state.status === "string" && Number.isFinite(state.begun))) throw new UnreadableRecord(join(dir, STATE), "it is not the state of a process");
  return state;
}

/** The JSON object in the file `name` of the folder `dir`, or null when it is not there. THROWS {@link UnreadableRecord}. */
function readJson<T>(dir: string, name: string): T | null {
  const path = join(dir, name);
  const text = readUnlessAbsent(path, () => readFileSync(path, "utf8"));
  if (text === null) return null;
  const parsed = attempt(() => JSON.parse(text) as T | null);
  if (parsed.ok && parsed.value !== null && typeof parsed.value === "object") return parsed.value;
  throw new UnreadableRecord(path, "it does not hold a JSON object");
}

/** Write `value` as the JSON file `name` of the folder `dir`, whole or not at all. */
function writeJson(dir: string, name: string, value: unknown): void {
  mkdirSync(dir, { recursive: true });
  const partial = join(dir, `.${name}.${process.pid}`);
  writeFileSync(partial, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(partial, join(dir, name));
}

/** The names of the folders in `path`; none when it is not there. THROWS {@link UnreadableRecord}. */
const foldersIn = (path: string): string[] => readUnlessAbsent(path, () => readdirSync(path, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)) ?? [];

/** What `read` gives of `path`, or null when nothing is there. THROWS {@link UnreadableRecord} for every other failure. */
function readUnlessAbsent<T>(path: string, read: () => T): T | null {
  const done = attempt(read);
  if (done.ok) return done.value;
  if ((done.error as NodeJS.ErrnoException).code === "ENOENT") return null;
  throw new UnreadableRecord(path, messageOf(done.error));
}
