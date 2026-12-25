// @ts-check
/**
 * The pull requests a finished run's outcome file says have ended (HEY-171).
 *
 * `outcome.json` is the worker's, and a run that opened a pull request wrote `ready-pr` ("Opened PR 121 ...") once. When that pull request merged, the file went on saying so, and a reader of the file alone took the pull request for open. The
 * board never changes what the worker wrote: it adds `merged` and `closed` beside it (`BOARD_KEYS`), once every pull request of the run has ended, with the commit that merged each and when. The kind is never touched, so the pool and the Stop
 * hook read the rewritten file as they read the first.
 */
import { existsSync, readFileSync, renameSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { attempt } from "../../lib/attempt.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import type { ClosedPull, MergedPull } from "../ticket-source/outcome.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { RunEvent } from "../queue/run-log.ts";

/** The pull requests of a run that have ended, as the outcome file lists them. */
export type SettledPulls = Readonly<{ merged: readonly MergedPull[]; closed: readonly ClosedPull[] }>;

/** What is known of when each closed pull request closed, by address: a time (ISO), or null when the host did not say. A pull request not in the record has not been asked. */
export type ClosedTimes = ReadonlyMap<string, string | null>;

/** One pull request of a run that ended: merged, or closed unmerged. */
type EndedPull = Readonly<{ merged: MergedPull } | { closed: ClosedPull }>;

/**
 * The pull requests of `entry` that have ended, once EVERY pull request it holds has merged or closed and what the file records of each is known: a merged one's `merged` event in `events` holds its commit (null when the host did not say), and a
 * closed one's time is in `closedTimes`. Null while any pull request is open or unread, or when the run holds none. PURE.
 * @param entry the finished run
 * @param events the run's log
 * @param closedTimes what is known of when each closed pull request closed
 */
export function settledPulls(entry: Entry, events: readonly RunEvent[], closedTimes: ClosedTimes): SettledPulls | null {
  const urls = pullsOf(entry).map(({ url }) => url);
  if (urls.length === 0 || !urls.every((url) => entry.pullStates?.[url] === "merged" || entry.pullStates?.[url] === "closed")) return null;
  const ended = urls.map((url) => (entry.pullStates?.[url] === "closed" ? closedOf(url, closedTimes) : mergedOf(url, events)));
  if (ended.some((pull) => pull === null)) return null;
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
  return event?.kind === "merged" && event.commit !== undefined ? { merged: { url, commit: event.commit, at: event.mergedAt ?? null } } : null;
}

/**
 * Add `settled`'s lists to the outcome file at `path`, keeping every field the worker wrote, and say whether it wrote. The file is written beside the old one and renamed over it, so no reader sees a half-written file. A file that already carries
 * the same lists is not written again, a file that is missing or is no JSON object is not touched, and the lists of a file this wrote before are replaced. IMPURE: reads and writes `path`.
 * @param path the run's `outcome.json`
 * @param settled the pull requests of the run that ended
 */
export function writeSettled(path: string, settled: SettledPulls): boolean {
  const written = existsSync(path) ? objectIn(readFileSync(path, "utf8")) : null;
  if (written === null || typeof written.kind !== "string") return false;
  if (JSON.stringify(written.merged) === JSON.stringify(settled.merged) && JSON.stringify(written.closed) === JSON.stringify(settled.closed)) return false;
  replaceFile(path, { ...written, merged: settled.merged, closed: settled.closed });
  return true;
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
 * @param path the file's path
 * @param content the object to write
 */
function replaceFile(path: string, content: Readonly<Record<string, unknown>>): void {
  const next = `${path}.board.next`;
  const { atime, mtime } = statSync(path);
  writeFileSync(next, `${JSON.stringify(content, null, 2)}\n`);
  utimesSync(next, atime, mtime);
  renameSync(next, path);
}
