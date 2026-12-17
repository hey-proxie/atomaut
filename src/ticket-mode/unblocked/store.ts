// @ts-check
/**
 * What the unblocked sweep has seen, kept in the board's state directory so a restart keeps it (HEY-171).
 *
 * `<stateDir>/unblocked.json` holds `blocked` and `idle`, each a record of ticket key to the time (ms) it was first seen so. A ticket the board saw blocked before a restart is still queued when its last blocker completes after it, and one that has
 * stood unblocked and unqueued for ten minutes of a restart is listed five minutes later, not fifteen.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { NONE_SEEN, type Seen } from "./detect.ts";

/**
 * The file the sweep keeps what it has seen in, in the board's state directory.
 * @param stateDir the board's state directory
 */
export const unblockedPath = (stateDir: string): string => join(stateDir, "unblocked.json");

/**
 * Whether `value` is a record of ticket keys to times.
 * @param value what was read
 */
const isTimes = (value: unknown): value is Record<string, number> => typeof value === "object" && value !== null && !Array.isArray(value) && Object.values(value).every((each) => typeof each === "number" && Number.isFinite(each));

/**
 * What the sweep saw, as {@link save} wrote it; nothing for a missing file. A file that cannot be read THROWS: read as nothing seen, it would forget every ticket seen blocked, and none of them would be queued.
 * @param stateDir the board's state directory
 */
export function load(stateDir: string): Seen {
  const path = unblockedPath(stateDir);
  if (!existsSync(path)) return NONE_SEEN;
  const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<Record<keyof Seen, unknown>> | null;
  if (!isTimes(parsed?.blocked) || !isTimes(parsed.idle)) throw new Error(`${path} is not a record of the tickets seen`);
  return { blocked: parsed.blocked, idle: parsed.idle };
}

/**
 * Keep `seen` in `stateDir`: written beside the file and renamed over it, so a crash leaves the old one whole.
 * @param stateDir the board's state directory
 * @param seen what the sweep has seen
 */
export function save(stateDir: string, seen: Seen): void {
  const path = unblockedPath(stateDir);
  const next = `${path}.next`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(next, `${JSON.stringify(seen, null, 2)}\n`);
  renameSync(next, path);
}
