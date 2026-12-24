/**
 * What the janitor reads off one entry on disk: its newest write time, whether it is young, and whose it is and which filesystem it is on.
 */
import { lstatSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/** Whose a path is and which filesystem it is on, or `"unknown"`. */
export type PathStatus = { uid: number, dev: number } | "unknown";

/**
 * The newest mtime anywhere in the top two levels of `path`, or `"unknown"` when it cannot be read.
 *
 * TWO LEVELS RATHER THAN THE DIRECTORY ITSELF, because the directory's own mtime UNDERSTATES liveness and
 * was measured doing so: the live session `e624ede0…` had a top-level mtime of 13:00 while its own
 * `tasks/` directory inside it read 21:56 -- nearly nine hours of a session working, invisible to a
 * `stat` of the entry. Same shape as `recentGitActivity` taking the newest of `index`/`HEAD`/`logs/HEAD`
 * rather than one of them.
 *
 * Bounded at two levels rather than walked: the population is ~1,300 entries on a RAM-backed filesystem
 * every session shares, and every observed liveness marker (`tasks/`, `scratchpad/`) sits at that depth.
 *
 * The entry is read with `lstat`, so a symlink directly under the root is aged by the link itself: following it reads the target's time (a young target hides an old link) and a dangling one is unreadable for ever.
 *
 * @param path the entry to age
 * @returns number | "unknown"
 */
export function newestMtimeMs(path: string): number | "unknown" {
  const top = lstatOrUnknown(path);
  if (top === "unknown") return "unknown";
  if (!top.isDirectory()) return top.mtimeMs;
  return newestBelow(path, top.mtimeMs, 2);
}

/**
 * The entry's own stat, not followed, or `"unknown"` when it cannot be read.
 * @param path the entry to stat
 * @returns import("node:fs").Stats | "unknown"
 */
function lstatOrUnknown(path: string): import("node:fs").Stats | "unknown" {
  try {
    return lstatSync(path);
  } catch {
    return "unknown";
  }
}

/**
 * `newest`, raised by every entry `levels` deep below `dir`, or `"unknown"` when ANY directory or entry there cannot be read. An unreadable activity marker is not an absent one: a
 * session's `tasks/` that cannot be listed may be the very thing written an hour ago, so the age is not known and the caller refuses. An entry that is GONE (removed under us) is
 * the ordinary case on a busy `/tmp` and counts for nothing.
 * @param dir the directory to walk
 * @param newest the newest time found so far, in milliseconds
 * @param levels how many levels below `dir` to read
 * @returns number | "unknown"
 */
function newestBelow(dir: string, newest: number, levels: number): number | "unknown" {
  if (levels === 0) return newest;
  const names = namesIn(dir);
  if (names === "unknown") return "unknown";
  let latest: number | "unknown" = newest;
  for (const name of names) latest = latest === "unknown" ? latest : newestUnder(join(dir, name), latest, levels);
  return latest;
}

function newestUnder(child: string, latest: number, levels: number): number | "unknown" {
  const stat = statIfPresent(child);
  if (stat === "unknown") return "unknown";
  if (stat === null) return latest;
  const raised = Math.max(latest, stat.mtimeMs);
  return stat.isDirectory() ? newestBelow(child, raised, levels - 1) : raised;
}

/**
 * The names in `dir`: `[]` when it is gone, `"unknown"` for any other failure to list it.
 * @param dir the directory to list
 * @returns string[] | "unknown"
 */
function namesIn(dir: string): string[] | "unknown" {
  try {
    return readdirSync(dir);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? [] : "unknown";
  }
}

/**
 * The stat of `path` (a symlink followed), `null` when it is gone, `"unknown"` for any other failure.
 * @param path the path to stat
 * @returns import("node:fs").Stats | null | "unknown"
 */
function statIfPresent(path: string): import("node:fs").Stats | null | "unknown" {
  try {
    return statSync(path);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? null : "unknown";
  }
}

/**
 * @param path the path to read
 * @returns PathStatus
 */
export function statusOf(path: string): PathStatus {
  try {
    const { uid, dev } = lstatSync(path);
    return { uid, dev };
  } catch { return "unknown"; }
}

/**
 * Whether the path's own modification time is inside `windowMs` of `now`. `false` when it cannot be read: that case is the classifier's to refuse, with its reason.
 * @param path the path to read
 * @param now the time of the run, in milliseconds
 * @param windowMs the window, in milliseconds
 * @returns boolean
 */
export function youngByItself(path: string, now: number, windowMs: number): boolean {
  try {
    return now - lstatSync(path).mtimeMs < windowMs;
  } catch {
    return false;
  }
}
