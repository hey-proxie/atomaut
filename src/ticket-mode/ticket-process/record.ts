// @ts-check
/**
 * The files of a ticket process (HEY-261): a named, long-running process owned by a TICKET and not by its session. They are in `<stateDir>/tickets/<KEY>/processes/<name>/`, where the next session of the ticket and a restarted board find them.
 *
 * WHO WRITES WHAT: `spec.json` is the command's (`atomaut process`), `state.json` the supervisor's, and the command's as it starts and stops one, `output.log` the supervisor's, and `board.json` the board's alone. Each JSON file is written
 * whole and renamed into place, so no reader sees half of one. No variable's VALUE is ever in them, only the names.
 */
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { attempt } from "../../lib/attempt.ts";
import type { TicketProcessStep } from "../queue/run-log.ts";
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

/** The processes of the ticket `key` whose files are in `ticketDir`, by name. */
export const recordsOf = (ticketDir: string, key: string): ProcessRecord[] =>
  foldersIn(join(ticketDir, "processes")).sort().flatMap((name) => readRecord(ticketDir, key, name) ?? []);

/** The tickets that have a folder under `stateDir`. */
export const ticketKeysIn = (stateDir: string): string[] => foldersIn(ticketsDir(stateDir));

/** The processes of every ticket under `stateDir`. */
export const allRecords = (stateDir: string): ProcessRecord[] => ticketKeysIn(stateDir).flatMap((key) => recordsOf(ticketFilesDir(stateDir, key), key));

/** The process `name` of the ticket `key` whose files are in `ticketDir`, or null when there is none that can be read. */
export function readRecord(ticketDir: string, key: string, name: string): ProcessRecord | null {
  const dir = processDir(ticketDir, name);
  const spec = readSpec(dir);
  const state = readState(dir);
  return spec === null || state === null ? null : { key, dir, spec, state, note: readJson<BoardNote>(dir, NOTE) };
}

/** The spec in the folder `dir`, or null when it holds none that can be used. */
export function readSpec(dir: string): ProcessSpec | null {
  const spec = readJson<ProcessSpec>(dir, SPEC);
  const isWhole = spec !== null && PROCESS_NAME.test(spec.name) && [spec.command, spec.ports, spec.env].every(Array.isArray) && Number.isFinite(spec.deadline);
  return isWhole ? spec : null;
}

/** The state in the folder `dir`, or null when it holds none that can be used. */
export function readState(dir: string): ProcessState | null {
  const state = readJson<ProcessState>(dir, STATE);
  return state !== null && typeof state.status === "string" && Number.isFinite(state.begun) ? state : null;
}

/** The JSON file `name` of the folder `dir`, or null when it is not there or is not an object. */
function readJson<T>(dir: string, name: string): T | null {
  const read = attempt(() => JSON.parse(readFileSync(join(dir, name), "utf8")) as T | null);
  return read.ok && typeof read.value === "object" ? read.value : null;
}

/** Write `value` as the JSON file `name` of the folder `dir`, whole or not at all. */
function writeJson(dir: string, name: string, value: unknown): void {
  mkdirSync(dir, { recursive: true });
  const partial = join(dir, `.${name}.${process.pid}`);
  writeFileSync(partial, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(partial, join(dir, name));
}

/** The names of the folders in `path`; none when it is not there. */
function foldersIn(path: string): string[] {
  const read = attempt(() => readdirSync(path, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name));
  return read.ok ? read.value : [];
}
