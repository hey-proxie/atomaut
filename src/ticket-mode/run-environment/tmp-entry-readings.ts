/**
 * The board's history of how many entries `/tmp` held, one JSON line per read of it (HEY-45), so "did it stay under its limit for 7 days" can be answered after the fact.
 *
 * THE ALERT KEEPS ONLY THE LAST COUNT (`host-alerts.ts`), so a count that stayed low and a count nobody read looked the same. The history is written by the board's own read, and needs no janitor.
 *
 * A FAILED READ IS A LINE TOO, with `count: null` and why: it can never read as a count under the limit. A day with no line is a gap, not a zero.
 *
 * THE FILE HOLDS UP TO A DAY MORE THAN {@link TMP_READINGS_KEEP_MS}. It is appended to, and cut back to that span (a temporary file, then `rename`) on the first read after a start, and after that only once its oldest line is more than a day past it.
 * So a full history is rewritten about once a day. Cut as soon as a line aged out, it was rewritten whole at every read.
 * @module
 */
import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { log } from "../pool/pool-state.ts";

/** The history's name in the host's state directory. */
export const TMP_READINGS_FILE = "tmp-entry-readings.jsonl";

/** How old a line may be and still be kept by a cut: the 7 days a check reads, and a day of margin. */
export const TMP_READINGS_KEEP_MS = 8 * 24 * 60 * 60_000;

const DAY_MS = 24 * 60 * 60_000;
/** How far past {@link TMP_READINGS_KEEP_MS} the oldest line may be before a running board cuts the file. */
const TRIM_SLACK_MS = DAY_MS;
const ERROR_CHARS = 200;

/** What one read of `/tmp` found: its count of entries, or why there is none. */
export type TmpRead = Readonly<{ count: number }> | Readonly<{ error: string }>;

/** One UTC day of the history. `readings` are the reads that counted, `highest` the most they counted (null when none did), `failed` the reads that could not count. */
export type TmpDay = Readonly<{ day: string; readings: number; highest: number | null; failed: number }>;

type Reading = Readonly<{ at: number; count: number | null }>;

/** One board's writer of the history: it remembers how old the file's oldest line is, so that the file is rewritten about once a day and not at each read. */
export class TmpHistory {
  #oldestAt: number | null = null;
  #saidFailure = false;

  /**
   * Add one read to the history, and now and then drop the lines older than {@link TMP_READINGS_KEEP_MS}. NEVER THROWS: the history must not break the alert that is read with it, so a failure is logged, once, and dropped.
   * @param stateDir the host's state directory
   * @param at when the read started, in ms since the epoch
   * @param read what it found
   */
  keep(stateDir: string, at: number, read: TmpRead): void {
    try {
      this.#appendAndTrim(stateDir, readingLine(at, read), at - TMP_READINGS_KEEP_MS);
    } catch (error) {
      this.#sayOnce(error);
    }
  }

  /**
   * Append `line` to the history in `stateDir`, then drop the lines older than `cutoff`: at the first line after a start, and later only once the oldest is more than {@link TRIM_SLACK_MS} older than `cutoff`.
   * A write cut short by a crash leaves no newline, so the first line after a start begins its own; the trim drops the empty line that leaves when there was none.
   */
  #appendAndTrim(stateDir: string, line: string, cutoff: number): void {
    const path = join(stateDir, TMP_READINGS_FILE);
    mkdirSync(stateDir, { recursive: true });
    appendFileSync(path, `${this.#oldestAt === null ? "\n" : ""}${line}\n`);
    if (this.#oldestAt === null || this.#oldestAt < cutoff - TRIM_SLACK_MS) this.#oldestAt = trim(path, cutoff);
  }

  #sayOnce(error: unknown): void {
    if (this.#saidFailure) return;
    this.#saidFailure = true;
    log(`${TMP_READINGS_FILE} could not be written, so the /tmp history has a gap: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
  }
}

/**
 * The history's line for one read, without its newline. PURE.
 * @param at when the read started, in ms since the epoch
 * @param read what it found; of an error, the first line is kept, cut at 200 characters
 */
export function readingLine(at: number, read: TmpRead): string {
  const found = "count" in read ? { count: read.count } : { count: null, error: read.error.split("\n")[0].slice(0, ERROR_CHARS) };
  return JSON.stringify({ at: new Date(at).toISOString(), ...found });
}

/** Rewrite the file at `path` with the lines at or after `cutoff`, and answer the time of the oldest. A line that is not a reading is dropped. */
function trim(path: string, cutoff: number): number {
  const kept = readFileSync(path, "utf8").split("\n").flatMap((line) => {
    const reading = parseReading(line);
    return reading !== null && reading.at >= cutoff ? [{ line, at: reading.at }] : [];
  });
  replaceFile(path, kept.map(({ line }) => `${line}\n`).join(""));
  return kept.reduce((oldest, { at }) => Math.min(oldest, at), Number.POSITIVE_INFINITY);
}

/** Put `text` in place of the file at `path`, whole or not at all: a write that fails (a full disk) takes its temporary file with it. */
function replaceFile(path: string, text: string): void {
  const temporary = `${path}.tmp`;
  try {
    writeFileSync(temporary, text);
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

/** The reading that `line` holds, or null when it holds none, as a cut-off write does. */
function parseReading(line: string): Reading | null {
  try {
    return readingOf(JSON.parse(line));
  } catch {
    return null;
  }
}

/** `entry` as a reading: it needs a time, and a count that is a number or the null of a failed read. */
function readingOf(entry: unknown): Reading | null {
  const { at, count } = entry as { at?: unknown; count?: unknown };
  const time = typeof at === "string" ? Date.parse(at) : Number.NaN;
  if (!Number.isFinite(time)) return null;
  return count === null || typeof count === "number" ? { at: time, count } : null;
}

/**
 * THE HISTORY, READ BY UTC DAY: this is how a check over several days is answered from the file. PURE.
 * @param lines the file's lines; one that is not a reading is ignored
 * @param from a time on the first day, in ms since the epoch
 * @param dayCount how many days, from that one
 */
export function tmpHistoryByDay(lines: readonly string[], from: number, dayCount: number): readonly TmpDay[] {
  const readings = lines.flatMap((line) => parseReading(line) ?? []);
  return Array.from({ length: dayCount }, (_, offset) => {
    const day = utcDay(from + offset * DAY_MS);
    return dayOf(day, readings.filter(({ at }) => utcDay(at) === day));
  });
}

/** The UTC date of `at`, as `YYYY-MM-DD`. */
function utcDay(at: number): string {
  return new Date(at).toISOString().slice(0, "YYYY-MM-DD".length);
}

/** What the `readings` of one `day` come to. */
function dayOf(day: string, readings: readonly Reading[]): TmpDay {
  const counts = readings.flatMap(({ count }) => count ?? []);
  return { day, readings: counts.length, highest: counts.length === 0 ? null : Math.max(...counts), failed: readings.length - counts.length };
}

/**
 * Whether the history shows `/tmp` under `limit` on every one of `days`: each has at least one count, and none reached the limit. A day with no count is not "under". PURE.
 * @param days the days of {@link tmpHistoryByDay}
 * @param limit the count no day may reach
 */
export function stayedUnder(days: readonly TmpDay[], limit: number): boolean {
  return days.length > 0 && days.every(({ highest }) => highest !== null && highest < limit);
}
