/**
 * Whether a folder is made in memory or on the drive: which folders are small and thrown away, and whether the memory folder and the host have room.
 *
 * Installed beside `preload.ts` as CommonJS, and under the same limits: see there.
 *
 * @module
 */
import type { FolderPlan, Fs, NodePath, Place, Plan, RoomReads } from "../preload.types.ts";

const fs: Fs = require("fs");
const path: NodePath = require("path");

/** The names Playwright gives a browser's profile. */
const BROWSER_PROFILES = ["playwright_chromiumdev_profile-", "playwright_firefoxdev_profile-", "playwright_webkitdev_profile-"];

/** A test runner sets one of these in its processes, and their children inherit it: what is made there is a test's, and small (git fixtures). */
const TEST_RUNNER_MARKS = ["VITEST", "RSTEST", "JEST_WORKER_ID", "NODE_TEST_CONTEXT", "TEST_WORKER_INDEX"];

/** Playwright's folder of videos and traces, which is large: it stays on the drive under a test runner too. */
const TEST_ARTIFACTS = "playwright-artifacts-";

/** The file the board writes in a memory folder that is over its share. */
const FULL_MARKER = ".full";

const FREE_SHARE_NEEDED = 0.25;
const AVAILABLE_NEEDED = 4 * 1024 * 1024 * 1024;

/** What is read of the memory folder and the host before a folder is made. */
const liveReads: RoomReads = {
  isFolder: (folder: string) => fs.statSync(folder).isDirectory(),
  freeShare: (folder: string) => {
    const stats = fs.statfsSync(folder);
    return stats.bavail / stats.blocks;
  },
  availableBytes: () => {
    const available = /^MemAvailable:\s+(\d+) kB/m.exec(fs.readFileSync("/proc/meminfo", "utf8"));
    if (available === null) throw new Error("/proc/meminfo does not say how much memory is available");
    return Number(available[1]) * 1024;
  },
  isFull: (folder: string) => fs.existsSync(path.join(folder, FULL_MARKER)),
};

/**
 * The memory prefix to make `prefix` under, or null for the drive, saying why when it is one that would have been moved.
 * @param place the session's variables, the host's reads and where a fall back is said
 * @param prefix what the caller asked for
 */
function movedFor(place: Place, prefix: unknown): string | null {
  const planned = planFor(prefix, place);
  if (planned.reason !== null) place.fellBack(prefix, planned.reason);
  return planned.moved;
}

/**
 * What to do with one call: the prefix to make in memory (`moved`), or why it stays on the drive (`reason`), or neither for a folder that is none of ours.
 * @param prefix what the caller asked for
 * @param place the session's variables and the host's reads
 */
function planFor(prefix: unknown, place: Place): Plan {
  try {
    return plannedIn(prefix, place);
  } catch (error) {
    return { moved: null, reason: String((error && (error as Error).message) || error) };
  }
}

/**
 * {@link planFor}, which catches what this throws.
 * @param prefix what the caller asked for
 * @param place the session's variables and the host's reads
 * @param place.environment the session's variables
 * @param place.reads what is read of the host
 */
function plannedIn(prefix: unknown, { environment, reads }: Place): Plan {
  const moved = movedPrefix(prefix, environment);
  if (moved === null) return { moved, reason: null };
  const reason = roomRefusal(folderNamed(environment, "ATOMAUT_MEMORY_FOLDER"), reads);
  return { moved: reason === null ? moved : null, reason };
}

/**
 * The folder the session's variable `name` holds. THROWS when the program took the variable away while its folder was being made, which means the drive.
 * @param environment the session's variables
 * @param name the variable
 */
function folderNamed(environment: Place["environment"], name: string): string {
  const folder = environment[name];
  if (folder === undefined) throw new Error(`${name} is not set`);
  return folder;
}

/**
 * The memory prefix that `prefix` is moved to, or null for one that stays where it is.
 * @param prefix what the caller asked for
 * @param environment the session's variables
 */
function movedPrefix(prefix: unknown, environment: Place["environment"]): string | null {
  const folder = environment.ATOMAUT_MEMORY_FOLDER;
  const temporary = environment.ATOMAUT_SESSION_TMPDIR;
  if (!folder || !temporary || typeof prefix !== "string") return null;
  const cut = prefix.lastIndexOf(path.sep);
  const isInTemporary = cut !== -1 && path.resolve(prefix.slice(0, cut) || path.sep) === path.resolve(temporary);
  const name = prefix.slice(cut + 1);
  return isInTemporary && isThrownAway(name, environment) ? folder + path.sep + name : null;
}

/**
 * Is a folder of this name small and thrown away: a browser's profile, or a test's?
 * @param name the folder's name
 * @param environment the session's variables
 */
function isThrownAway(name: string, environment: Place["environment"]): boolean {
  if (BROWSER_PROFILES.some((start) => name.startsWith(start))) return true;
  return TEST_RUNNER_MARKS.some((mark) => environment[mark] !== undefined) && !name.startsWith(TEST_ARTIFACTS);
}

/**
 * Why the memory folder takes no new folder now, or null when it does.
 * @param folder the session's memory folder
 * @param reads what is read of the host
 */
function roomRefusal(folder: string, reads: RoomReads): string | null {
  if (!isThere(folder, reads)) return "the memory folder is missing";
  if (reads.isFull(folder)) return "this run's memory folder is over its share of 1 GB";
  if (reads.freeShare(folder) < FREE_SHARE_NEEDED) return "the memory filesystem has less than 25% free";
  return reads.availableBytes() < AVAILABLE_NEEDED ? "the host has less than 4 GB of memory available" : null;
}

/**
 * Is the memory folder there? Throws what a read throws for any other reason.
 * @param folder the session's memory folder
 * @param reads what is read of the host
 */
function isThere(folder: string, reads: RoomReads): boolean {
  try {
    return reads.isFolder(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

module.exports = { folderNamed, liveReads, movedFor, movedPrefix, roomRefusal } satisfies FolderPlan;
