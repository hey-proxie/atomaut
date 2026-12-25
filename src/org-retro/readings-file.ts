/**
 * The org-retro's own readings file, one JSON line per UTC date: how it is read, and the comparison of today's numbers with the latest earlier day.
 */
import { readFileSync } from "node:fs";
import type { Reading } from "./retro-window-and-journal-patterns.types.ts";
import type { PreviousReading, Readings, Verdict, VerdictInput } from "./readings-file.types.ts";

/** The file the report keeps its own readings in, one JSON line per UTC date, beside the wake ledger. */
export const READINGS_FILE = "org-retro-readings.jsonl";

/** A `worse` read on a day the Claude allowance held work for more than half of is `paused`: the org was not the cause, so it is not filed as a regression. */
export const PAUSED_SHARE = 0.5;

/**
 * `unknown` is a number or a previous file that could not be read; `no baseline` is a read that found nothing earlier. Neither is `same`, and
 * neither is a delta against 0: a comparison needs two numbers that were READ.
 * @param given the metric to compare, with its earlier reading and today's number
 * @param given.better which way is better for this metric
 * @param given.previous the earlier reading file as read (its status, and its numbers by metric id), or its refusal
 * @param given.id the metric's id in the earlier reading's numbers
 * @param given.current today's number, or null when it was not read
 */
export function verdictFor({ better, previous, id, current }: VerdictInput): Verdict {
  if (current === null || previous.status === "unreadable") return "unknown";
  const before = previous.numbers?.[id];
  if (before === null || before === undefined || previous.status === "none") return "no baseline";
  if (current === before) return "same";
  return (current < before) === (better === "lower") ? "better" : "worse";
}

/** @param path @returns {Readings} an absent file is a first day; any other failure to read is `unreadable`, never a first day */
export function readReadings(path: string): Readings {
  try {
    return parseReadings(readFileSync(path, "utf8"));
  } catch (error: any) {
    return error?.code === "ENOENT" ? { status: "none", entries: [], ioError: false, text: "" } : { status: "unreadable", entries: [], ioError: true, text: "" };
  }
}

/** @param text @returns {Readings} */
export function parseReadings(text: string): Readings {
  const entries: Reading[] = [];
  for (const line of text.split("\n")) {
    const parsed = line.trim() === "" ? null : readLine(line);
    if (parsed !== null) entries.push(parsed);
  }
  if (text.trim() === "") return { status: "none", entries, ioError: false, text };
  return { status: entries.length === 0 ? "unreadable" : "read", entries, ioError: false, text };
}

/**
 * A line that is not JSON is skipped; a file where no line reads is `unreadable` in `parseReadings`.
 * @param line one line of the readings file
 */
function readLine(line: string): Reading | null {
  try {
    const parsed = JSON.parse(line);
    return isReading(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** @param value @returns {value is Reading} */
function isReading(value: unknown): value is Reading {
  const entry = (value as any);
  return typeof entry?.date === "string" && /^\d{4}-\d\d-\d\d$/.test(entry.date) && typeof entry.numbers === "object" && entry.numbers !== null;
}

/**
 * The reading to compare against: the latest line from BEFORE `date`. A line for `date` itself is today's own (the offer repeating until it is
 * delivered) and is never its own baseline. `readings` absent is a read nobody made, which says `unknown` and never `no baseline`: only a read that found no file may say that.
 * @param readings the readings file as read, or absent when nobody read it
 * @param date the report's UTC date, as YYYY-MM-DD
 */
export function previousReading(readings: Readings | undefined, date: string): PreviousReading {
  if (readings === undefined || readings.status === "unreadable") return { status: "unreadable" };
  // eslint-disable-next-line unicorn/prefer-simple-sort-comparator -- the comparator stays as it is: it says 1 for two equal dates, so the later of two lines of one date keeps its place as the latest
  const earlier = readings.entries.filter((entry) => entry.date < date).toSorted((a, b) => (a.date < b.date ? -1 : 1));
  const latest = earlier.at(-1);
  return latest === undefined ? { status: "none" } : { status: "read", date: latest.date, numbers: latest.numbers, ...(latest.mergedRepositories && { mergedRepositories: latest.mergedRepositories }) };
}
