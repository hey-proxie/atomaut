// @ts-check
/**
 * The pull requests a finished run's outcome file says have ended (HEY-171).
 *
 * `outcome.json` is the worker's, and a run that opened a pull request wrote `ready-pr` ("Opened PR 121 ...") once. When that pull request merged, the file went on saying so, and a reader of the file alone took the pull request for open. The
 * board never changes what the worker wrote: it adds `merged` and `closed` beside it (`BOARD_KEYS`), once every pull request of the run has ended, with the commit that merged each and when. The kind is never touched, so the pool and the Stop
 * hook read the rewritten file as they read the first.
 */
import type { Stats } from "node:fs";

import { attempt, attemptAsync } from "../../lib/attempt.ts";
import { readOrNull } from "../../lib/unreadable.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import type { ClosedTimes, EndedPull, OutcomeFiles, ReadOutcomeWrite, SettledPulls, SettledWrite, SettledWriteResult } from "./outcome-file.types.ts";

/**
 * The pull requests of `entry` that have ended, once EVERY pull request it holds has merged or closed and what the file records of each is known: a merged one's `merged` event in `events` holds its commit (null when the host did not say), and a
 * closed one's time is in `closedTimes`. Null while any pull request is open or unread, or when the run holds none. PURE.
 * @param entry the finished run
 * @param events the run's log
 * @param closedTimes what is known of when each closed pull request closed
 */
export function settledPulls(entry: Entry, events: readonly RunEvent[], closedTimes: ClosedTimes): SettledPulls | null {
  const urls = pullsOf(entry).map(({ url }) => url);
  if (urls.length === 0 || urls.some((url) => !(entry.pullStates?.[url] === "merged" || entry.pullStates?.[url] === "closed"))) return null;
  const ended = urls.map((url) => (entry.pullStates?.[url] === "closed" ? closedOf(url, closedTimes) : mergedOf(url, events)));
  if (ended.includes(null)) return null;
  return { merged: ended.flatMap((pull) => (pull !== null && "merged" in pull ? [pull.merged] : [])), closed: ended.flatMap((pull) => (pull !== null && "closed" in pull ? [pull.closed] : [])) };
}

/**
 * The closed pull request at `url` with the time it closed, or null while that is unread. PURE.
 * @param url the pull request's address
 * @param closedTimes what is known of when each closed pull request closed
 */
const closedOf = (url: string, closedTimes: ClosedTimes): EndedPull | null => (closedTimes.has(url) ? { closed: { url, at: closedTimes.get(url) ?? null } } : null);

/**
 * The merged pull request at `url` with the commit and time its `merged` event holds, or null while no read has reached the event. PURE.
 * @param url the pull request's address
 * @param events the run's log
 */
function mergedOf(url: string, events: readonly RunEvent[]): EndedPull | null {
  const event = events.find((each) => each.kind === "merged" && each.url === url);
  return event?.kind === "merged" && event.commit !== undefined ? { merged: { url, commit: readOrNull(event.commit), at: event.mergedAt ?? null } } : null;
}

/** The writes under way, by the outcome file's path. */
const writes = new Map<string, Promise<SettledWriteResult>>();

/**
 * The end of the write of the outcome file at `path` that is under way, or null when none is. A run that starts again waits for it before its folder is cleared, so a rename cannot put the old outcome back.
 * @param path the run's `outcome.json`
 */
export function writeUnderWay(path: string): Promise<void> | null {
  const write = writes.get(path);
  return write === undefined ? null : ended(write);
}

async function ended(write: Promise<SettledWriteResult>): Promise<void> {
  await Promise.allSettled([write]);
}

/**
 * Add `settled`'s lists to the outcome file at `path`, keeping every field the worker wrote, without holding the thread. The file is written beside the old one and renamed over it, so no reader sees a half-written file. Answers `left` for a file
 * that already carries the same lists, is missing or is no JSON object, and `superseded`, with nothing changed, when the file changed or the lists stopped being wanted while it was written. IMPURE: reads and writes `path`.
 * @param path the run's `outcome.json`
 * @param settled the pull requests of the run that ended
 * @param write the file calls, and whether these lists are still the ones to write
 */
export function writeSettled(path: string, settled: SettledPulls, write: SettledWrite): Promise<SettledWriteResult> {
  const done = forgetting(path, addSettled(path, settled, write));
  writes.set(path, done);
  return done;
}

async function forgetting(path: string, write: Promise<SettledWriteResult>): Promise<SettledWriteResult> {
  try {
    return await write;
  } finally {
    writes.delete(path);
  }
}

async function addSettled(path: string, settled: SettledPulls, write: SettledWrite): Promise<SettledWriteResult> {
  const { files } = write;
  const read = await statOrNull(files, path);
  const written = read === null ? null : objectIn(await files.readFile(path, "utf8"));
  if (read === null || written === null || typeof written.kind !== "string") return "left";
  if (JSON.stringify(written.merged) === JSON.stringify(settled.merged) && JSON.stringify(written.closed) === JSON.stringify(settled.closed)) return "left";
  return replaceFile(path, { ...written, merged: settled.merged, closed: settled.closed }, { ...write, read });
}

/**
 * What the file at `path` is now, or null when there is none. THROWS for any other failure, so it is logged and tried again, not remembered as done.
 * @param files the file calls
 * @param path the file's path
 */
async function statOrNull(files: OutcomeFiles, path: string): Promise<Stats | null> {
  const found = await attemptAsync(() => files.stat(path));
  if (found.ok) return found.value;
  if ((found.error as NodeJS.ErrnoException).code === "ENOENT") return null;
  throw found.error;
}

/**
 * The outcome file's text as an object, or null when it is no JSON object: the board adds to a file it can read as the worker's, and leaves any other alone. PURE.
 * @param text the file's text
 */
function objectIn(text: string): Record<string, unknown> | null {
  const parsed = attempt((): unknown => JSON.parse(text));
  const value = parsed.ok ? parsed.value : null;
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/**
 * Write `content` as the JSON of the file at `path`: beside it first, then renamed over it, with the time the file had. THE FILE KEEPS ITS TIME because the pool reads a time past the run end as the worker's new outcome (`watchParked`), and this is the board's write.
 * Just before the rename it asks again whether the file is the one that was read and the lists are still wanted: an outcome the worker wrote meanwhile stays.
 * @param path the file's path
 * @param content the object to write
 * @param write the file calls, what the file was when it was read, and whether the lists are still wanted
 */
async function replaceFile(path: string, content: Readonly<Record<string, unknown>>, write: ReadOutcomeWrite): Promise<SettledWriteResult> {
  const { files, read } = write, next = `${path}.board.next`;
  await files.writeFile(next, `${JSON.stringify(content, null, 2)}\n`);
  await files.utimes(next, read.atime, read.mtime);
  const now = await statOrNull(files, path);
  if (isSameFile(read, now) && write.isStillWanted()) {
    await files.rename(next, path);
    return "written";
  }
  await files.rm(next, { force: true });
  return "superseded";
}

/**
 * Whether `now` is the file that was `read`, unchanged. PURE.
 * @param read what the file was when it was read
 * @param now what it is, or null when it cannot be had
 */
const isSameFile = (read: Stats, now: Stats | null): boolean => now?.mtimeMs === read.mtimeMs && now.size === read.size && now.ino === read.ino;
