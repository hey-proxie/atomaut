/**
 * What Codex's session files say of the ChatGPT plan's limits (HEY-397). Codex writes `payload.rate_limits` into each session's records: `primary` is the 5-hour window and `secondary` the week's.
 * The newest record by its own `timestamp` is the reading. Only the end of each file is read, and a half-written line is skipped. A file last written before the newest record found, and before the oldest
 * reading asked for, is not read: it can hold neither. Asynchronous, so it never holds the board's loop.
 */
import { type FileHandle, open, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { CodexHistory, CodexLimits, Gathered, GatheredReadings, LimitWindow, RawWindow, RawWindows, ReadingOrUnreadable, Seen, SessionRecord, TaggedLimits, Written } from "./codex-limits.types.ts";

/** How much of the end of a session file is read: a `token_count` record is about 1 KB, and a long command output before it about 100 KB. */
const TAIL_BYTES = 512 * 1024;

/** How many of the newest day folders are read: a session is filed under the day it started, and may still be written the next. */
const DAY_FOLDERS = 3;

const MS_PER_SECOND = 1000;

/**
 * Where Codex keeps its session files: `$CODEX_HOME/sessions`, else `~/.codex/sessions`.
 * @param environment the environment the Codex home is read from
 */
export const codexSessionsDirectoryOf = (environment: Readonly<Record<string, string | undefined>>): string => join(environment.CODEX_HOME || join(environment.HOME || homedir(), ".codex"), "sessions");

/**
 * The newest reading of the limits under `sessions`.
 * @param sessions Codex's sessions folder
 */
export async function readCodexLimits(sessions: string): Promise<CodexLimits> {
  const { limits } = await readCodexHistory(sessions, Infinity);
  return limits;
}

/**
 * The newest reading of the limits under `sessions`, with every reading written at or after `since` that the files' ends hold, in no order: what a pace is worked out from.
 * @param sessions Codex's sessions folder
 * @param since the time of the oldest reading wanted (epoch ms)
 */
export async function readCodexHistory(sessions: string, since: number): Promise<CodexHistory> {
  try {
    return await readingsIn(await newestDayFolders(sessions), since);
  } catch (error) {
    return { limits: { kind: "unreadable", why: Error.isError(error) ? error.message : String(error) }, history: [] };
  }
}

/** The paths of the newest {@link DAY_FOLDERS} `<year>/<month>/<day>` folders under `sessions`. */
async function newestDayFolders(sessions: string): Promise<string[]> {
  const years = await namesNewestFirst(sessions);
  const months = await childrenUpTo(years.map((year) => join(sessions, year)), 2);
  const days = await childrenUpTo(months, DAY_FOLDERS);
  return days.slice(0, DAY_FOLDERS);
}

/** The entries of `directory`, newest name first; none when there is no such folder. */
async function namesNewestFirst(directory: string): Promise<string[]> {
  try {
    const names = await readdir(directory);
    return names.toSorted((left, right) => compareCodeUnits(right, left));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/** The folders inside `parents`, in order, until there are at least `wanted`. */
async function childrenUpTo(parents: readonly string[], wanted: number): Promise<string[]> {
  const children: string[] = [];
  for (const parent of parents) {
    if (children.length >= wanted) break;
    children.push(...(await childrenOf(parent)));
  }
  return children;
}

const childrenOf = async (directory: string): Promise<string[]> => {
  const names = await namesNewestFirst(directory);
  return names.map((name) => join(directory, name));
};

async function readingsIn(folders: readonly string[], since: number): Promise<GatheredReadings> {
  const listed = await Promise.all(folders.map(childrenOf));
  const files = listed.flat().filter((path) => path.endsWith(".jsonl"));
  const { newest, seen } = await seenIn(await latestWrittenFirst(files), since);
  const history = seen.map(readingOf).filter((each) => each.kind === "read").map(({ at, fiveHour, week }) => ({ at, fiveHour, week }));
  return { limits: newest === null ? { kind: "missing" } : readingOf(newest), history };
}

async function latestWrittenFirst(files: readonly string[]): Promise<Written[]> {
  const written = await Promise.all(
    files.map(async (path) => {
      const { mtimeMs } = await stat(path);
      return { path, writtenAt: mtimeMs };
    }),
  );
  return written.toSorted((a, b) => b.writtenAt - a.writtenAt);
}

/** The newest record of the limits in `files`, and every record written at or after `since`, read one file at a time. */
async function seenIn(files: readonly Written[], since: number): Promise<Gathered> {
  let gathered: Gathered = { newest: null, seen: [] };
  for (const file of files) {
    if (isOlderThanWanted(file, gathered.newest, since)) break;
    gathered = withRecords(gathered, limitsIn(await tailOf(file.path), since), since);
  }
  return gathered;
}

/** Whether a file last written at `writtenAt` can hold neither a record newer than `newest` nor one of `since` or later. */
const isOlderThanWanted = ({ writtenAt }: Written, newest: Seen | null, since: number): boolean => newest !== null && writtenAt < Math.min(newest.at, since);

const withRecords = ({ newest, seen }: Gathered, records: readonly Seen[], since: number): Gathered => ({ newest: newestOfAll(newest, records), seen: [...seen, ...records.filter((record) => record.at >= since)] });

const newestOfAll = (held: Seen | null, records: readonly Seen[]): Seen | null => {
  let newest = held;
  for (const record of records) newest = newerOf(newest, record);
  return newest;
};

const newerOf = (held: Seen | null, seen: Seen): Seen => (held !== null && held.at >= seen.at ? held : seen);

async function tailOf(path: string): Promise<string> {
  await using handle = await open(path, "r");
  return await endOf(handle);
}

/** The last {@link TAIL_BYTES} of the file `handle` is open on. */
async function endOf(handle: FileHandle): Promise<string> {
  const { size } = await handle.stat();
  const length = Math.min(size, TAIL_BYTES);
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buffer, 0, length, size - length);
  return buffer.subarray(0, bytesRead).toString("utf8");
}

/** The records of `text` that carry limits, from the last back to the first one older than `since`, which is kept: it may be the newest. A line cut by the tail's start, or half written at its end, is no JSON and is skipped. */
function limitsIn(text: string, since: number): Seen[] {
  const lines = text.split("\n");
  const found: Seen[] = [];
  for (let index = lines.length - 1; index >= 0 && !hasReachedPast(found, since); index -= 1) found.push(...seenInLine(lines[index]));
  return found;
}

const hasReachedPast = (found: readonly Seen[], since: number): boolean => {
  const oldest = found.at(-1);
  return oldest !== undefined && oldest.at < since;
};

function seenInLine(line: string): Seen[] {
  const seen = line.includes('"rate_limits"') ? limitsOfLine(line) : null;
  return seen === null ? [] : [seen];
}

function limitsOfLine(line: string): Seen | null {
  try {
    return limitsOfRecord(JSON.parse(line));
  } catch {
    return null;
  }
}

function limitsOfRecord(record: SessionRecord): Seen | null {
  const at = Date.parse(String(record.timestamp));
  const limits = record.payload?.rate_limits ?? null;
  return limits === null || Number.isNaN(at) || isOtherLimit(limits) ? null : { at, limits };
}

/** Whether `limits` are of a limit other than the plan's own, which `limit_id` names `codex`. */
function isOtherLimit(limits: unknown): boolean {
  const { limit_id: id } = limits as TaggedLimits;
  return typeof id === "string" && id !== "codex";
}

function readingOf({ at, limits }: Seen): ReadingOrUnreadable {
  const { primary, secondary } = limits as RawWindows;
  const fiveHour = windowOf(primary);
  const week = windowOf(secondary);
  if (fiveHour === null || week === null) return { kind: "unreadable", why: "the newest record of the limits does not hold both windows, each with its use and reset" };
  return { kind: "read", at, fiveHour, week };
}

function windowOf(value: unknown): LimitWindow | null {
  const raw: RawWindow = typeof value === "object" && value !== null ? (value as RawWindow) : {};
  const { used_percent: used, resets_at: resets } = raw;
  return typeof used === "number" && typeof resets === "number" ? { usedPercent: used, resetsAt: resets * MS_PER_SECOND } : null;
}
