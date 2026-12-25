// @ts-check
/**
 * Only the pool's sweep writes this file, and each change reads it, changes it and writes it back with nothing awaited in between.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Watch } from "./watch.ts";

/** The file the watches are kept in: beside the queue and the After-merge checks. */
export const RELIABILITY_WATCHES_FILE = "reliability-watches.json";

/** What the file holds: each watch by its ticket's key. */
export type WatchesFile = Readonly<{ watches: Readonly<Record<string, Watch>> }>;

export const emptyWatches = (): WatchesFile => ({ watches: {} });

/** Where `stateDir`'s board keeps its reliability watches. */
export const reliabilityWatchesPath = (stateDir: string): string => join(stateDir, "tickets", RELIABILITY_WATCHES_FILE);

const STATES: ReadonlySet<unknown> = new Set(["open", "watching", "breached", "reopened", "held"]);

/**
 * Read the file, change it, and write it back when the change gave a new file. Returns the file as it now is.
 * @param path the file's path
 * @param change the change, which returns the file it wants written
 */
export function changeWatches(path: string, change: (file: WatchesFile) => WatchesFile): WatchesFile {
  const before = loadWatches(path);
  const after = change(before);
  if (after !== before) saveWatches(path, after);
  return after;
}

/**
 * Replace the file whole: write beside it, then rename over it.
 * @param path the file's path
 * @param file what the file holds
 */
export function saveWatches(path: string, file: WatchesFile): void {
  mkdirSync(dirname(path), { recursive: true });
  const next = `${path}.next`;
  writeFileSync(next, `${JSON.stringify(file, null, 2)}\n`);
  renameSync(next, path);
}

/**
 * The watches on disk, or none when there is no file. A file that cannot be read THROWS: read as empty, it would be written over, and every reopen it records lost.
 * @param path the file's path
 */
export function loadWatches(path: string): WatchesFile {
  if (!existsSync(path)) return emptyWatches();
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isWatchesFile(parsed)) throw new Error(`${path} is not a reliability watch record`);
  return parsed;
}

/**
 * Whether `value` is what {@link saveWatches} writes: `watches` maps keys to records with a known state.
 * @param value the parsed file
 */
function isWatchesFile(value: unknown): value is WatchesFile {
  if (typeof value !== "object" || value === null) return false;
  const { watches } = value as { watches?: unknown };
  if (typeof watches !== "object" || watches === null || Array.isArray(watches)) return false;
  return Object.values(watches).every((watch) => typeof watch === "object" && watch !== null && STATES.has((watch as { state?: unknown }).state));
}
