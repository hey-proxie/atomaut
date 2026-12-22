// @ts-check
/**
 * When each dead blocker was first seen so (HEY-263), kept in the board's state directory so a restart does not reset its 30 minutes: `<stateDir>/dead-blockers.json`, a record of ticket key to time (ms).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export type FirstSeen = Readonly<Record<string, number>>;

/**
 * The file the times are kept in.
 * @param stateDir the board's state directory
 */
export const deadBlockersPath = (stateDir: string): string => join(stateDir, "dead-blockers.json");

/**
 * Whether `value` is a record of ticket keys to times.
 * @param value what was read
 */
const isTimes = (value: unknown): value is FirstSeen => typeof value === "object" && value !== null && !Array.isArray(value) && Object.values(value).every((each) => Number.isFinite(each));

/**
 * The times as {@link save} wrote them; none for a missing file. A file that cannot be read THROWS.
 * @param stateDir the board's state directory
 */
export function load(stateDir: string): FirstSeen {
  const path = deadBlockersPath(stateDir);
  if (!existsSync(path)) return {};
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isTimes(parsed)) throw new Error(`${path} is not a record of dead blockers`);
  return parsed;
}

/**
 * Keep `seen`: written beside the file and renamed over it, so a crash leaves the old one whole.
 * @param stateDir the board's state directory
 * @param seen when each root was first seen dead
 */
export function save(stateDir: string, seen: FirstSeen): void {
  const path = deadBlockersPath(stateDir);
  const next = `${path}.next`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(next, `${JSON.stringify(seen, null, 2)}\n`);
  renameSync(next, path);
}
