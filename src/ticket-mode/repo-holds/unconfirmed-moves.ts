// @ts-check
/**
 * HEY-392: the sends to another board that got no answer yet, `unconfirmed-moves.json` in the state directory: a list of ticket keys.
 *
 * A SEND THAT GOT NO ANSWER MAY HAVE BEEN FILED, so the board never repeats it by itself (`away-moves.ts`): a person looks on the other board first. A key is written BEFORE the send, so a board that restarts during it knows as well,
 * and dropped once the other board answers. A file that cannot be read THROWS: read as empty, it would file again. It is the board's to write, and the ticket hook refuses a run that names it.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** The record's file name. */
export const UNCONFIRMED_MOVES_FILE = "unconfirmed-moves.json";

/**
 * Record that a send of `key` has no answer.
 *
 * @param stateDirectory the board's state directory
 * @param key the ticket's key
 */
export function noteUnconfirmed(stateDirectory: string, key: string): void {
  save(stateDirectory, new Set([...unconfirmedMoves(stateDirectory), key]));
}

/**
 * The keys whose send has no answer, none for a missing file.
 *
 * @param stateDirectory the board's state directory
 */
export function unconfirmedMoves(stateDirectory: string): ReadonlySet<string> {
  const path = join(stateDirectory, UNCONFIRMED_MOVES_FILE);
  if (!existsSync(path)) return new Set();
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(parsed) || !parsed.every((key) => typeof key === "string")) throw new Error(`${path} is not the board's record of unconfirmed moves`);
  return new Set(parsed);
}

/**
 * Write the keys: to a temporary file beside the file, then renamed over it.
 *
 * @param stateDirectory the board's state directory
 * @param keys the keys to keep
 */
function save(stateDirectory: string, keys: ReadonlySet<string>): void {
  const path = join(stateDirectory, UNCONFIRMED_MOVES_FILE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.next`, `${JSON.stringify([...keys])}\n`);
  renameSync(`${path}.next`, path);
}

/**
 * Drop the records of `keys`. Nothing is written when none is recorded.
 *
 * @param stateDirectory the board's state directory
 * @param keys the tickets' keys
 */
export function dropUnconfirmed(stateDirectory: string, keys: readonly string[]): void {
  const kept = unconfirmedMoves(stateDirectory);
  const next = new Set([...kept].filter((key) => !keys.includes(key)));
  if (next.size !== kept.size) save(stateDirectory, next);
}
