// @ts-check
/**
 * module: the speech queue's files: tickets and the player on record, read and written so that two processes never see half of one (HEY-70)
 */
import { linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const TICKET_NAME = /^\d{12}$/;
const NUMBER_WIDTH = 12;
export const PLAYER_FILE = "player.json";
export const PRIVATE_FILE = 0o600;
const PRIVATE_DIRECTORY = 0o700;

/**
 * What a playing program is known by: the ticket it plays for, its pid and, for a player of a file, that file. A sound the voice helper plays (HEY-72) has `helper: true` and the pid of the process
 * that sent it: that pid is the sender's and not a player to kill, and an interrupt tells the helper to stop.
 */
export type Player = Readonly<{ ticket: string; pid: number; file?: string; helper?: true }>;
export type Ticket = Readonly<{ id: string; pid: number; at: number }>;

/** Writes `ticket` into `directory` under the first free number after the last. It is linked into place whole, so nobody reads half of it. */
export function enqueue(directory: string, ticket: Ticket): string {
  mkdirSync(directory, { recursive: true, mode: PRIVATE_DIRECTORY });
  const temporary = join(directory, `.${ticket.id}`);
  writeFileSync(temporary, JSON.stringify(ticket), { mode: PRIVATE_FILE });
  return linkThenRemove(temporary, directory);
}

/** Links `temporary` to the next number of `directory`, then removes it. */
function linkThenRemove(temporary: string, directory: string): string {
  try {
    return linkAtNextNumber(temporary, directory);
  } finally {
    rmSync(temporary, { force: true });
  }
}

/** The name in `directory` that `temporary` was linked to: another process may take a number first. */
function linkAtNextNumber(temporary: string, directory: string): string {
  for (let number = Number(namesIn(directory).at(-1) ?? 0) + 1; ; number += 1) {
    const name = String(number).padStart(NUMBER_WIDTH, "0");
    if (linkedAs(temporary, join(directory, name))) return name;
  }
}

/** True when `temporary` is now `path` too; false when the name was taken. */
function linkedAs(temporary: string, path: string): boolean {
  try {
    linkSync(temporary, path);
    return true;
  } catch (error) {
    return rethrowUnless("EEXIST", error, false);
  }
}

/** Puts `player` on record in `directory`. It is renamed into place whole, so nobody reads half of it. */
export function recordPlayer(directory: string, player: Player): void {
  const temporary = join(directory, `.${PLAYER_FILE}.${player.ticket}`);
  writeFileSync(temporary, JSON.stringify(player), { mode: PRIVATE_FILE });
  renameSync(temporary, join(directory, PLAYER_FILE));
}

/** The ticket names in `directory`, oldest first; none when there is no directory yet. */
export function namesIn(directory: string): string[] {
  try {
    return readdirSync(directory).filter((name) => TICKET_NAME.test(name)).sort();
  } catch (error) {
    return rethrowUnless("ENOENT", error, []);
  }
}

/** What the file at `path` holds; null when it is gone or half written. */
export function readJson<Value>(path: string): Value | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Value;
  } catch (error) {
    return error instanceof SyntaxError ? null : rethrowUnless("ENOENT", error, null);
  }
}

/** `otherwise` when `error` carries `code`; anything else is thrown. */
function rethrowUnless<Value>(code: string, error: unknown, otherwise: Value): Value {
  if ((error as NodeJS.ErrnoException).code !== code) throw error;
  return otherwise;
}
