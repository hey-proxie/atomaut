/**
 * The org-retro's own readings file, one JSON line per UTC date: how it is read, and the comparison of today's numbers with the latest earlier day.
 */
import { readFileSync } from "node:fs";
import type { Reading } from "./retro-window-and-journal-patterns.ts";

/** The file the report keeps its own readings in, one JSON line per UTC date, beside the wake ledger. */
export const READINGS_FILE = "org-retro-readings.jsonl";

/**
 * What the readings file said: `none` is a file that is absent or empty (a first day), `unreadable` is one that could not be read or holds no line that parses, and the two NEVER share a verdict. `ioError` marks the unreadable that is the disk's, where appending could write a second line for a date.
 */
export type Readings = { status: "none" | "read" | "unreadable", entries: Reading[], ioError: boolean, text: string };

/**
 * `undefined` is a metric with nothing to measure today (no regression opened), which is neither a failure to read nor a 0
 */
export type Verdict = "better" | "worse" | "same" | "no baseline" | "unknown" | "undefined" | "paused";

/** A `worse` read on a day the Claude allowance held work for more than half of is `paused`: the org was not the cause, so it is not filed as a regression. */
export const PAUSED_SHARE = 0.5;

/**
 * `unknown` is a number or a previous file that could not be read; `no baseline` is a read that found nothing earlier. Neither is `same`, and
 * neither is a delta against 0: a comparison needs two numbers that were READ.
 * @param given the metric to compare, with its earlier reading and today's number
 * @param given.better which way is better for this metric
 * @param given.previous the earlier reading file as read, or its refusal
 * @param given.previous.status whether the earlier file was read, is absent, or is unreadable
 * @param given.previous.numbers the earlier file's numbers, by metric id
 * @param given.id the metric's id in the earlier reading's numbers
 * @param given.current today's number, or null when it was not read
 */
export function verdictFor({ better, previous, id, current }: { better: "lower" | "higher"; previous: { status: string; numbers?: Record<string, number | null>; }; id: string; current: number | null; }): Verdict {
  if (previous.status === "unreadable" || current === null) return "unknown";
  const before = previous.numbers?.[id];
  if (previous.status === "none" || before === null || before === undefined) return "no baseline";
  if (current === before) return "same";
  return (current < before) === (better === "lower") ? "better" : "worse";
}

/** @param path @returns {Readings} an absent file is a first day; any other failure to read is `unreadable`, never a first day */
export function readReadings(path: string): Readings {
  try {
    return parseReadings(readFileSync(path, "utf8"));
  } catch (err: any) {
    return err?.code === "ENOENT" ? { status: "none", entries: [], ioError: false, text: "" } : { status: "unreadable", entries: [], ioError: true, text: "" };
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
export function previousReading(readings: Readings | undefined, date: string): { status: "none" | "unreadable"; } | { status: "read"; date: string; numbers: Record<string, number | null>; mergedRepositories?: string[]; } {
  if (readings === undefined || readings.status === "unreadable") return { status: "unreadable" };
  const earlier = readings.entries.filter((e) => e.date < date).sort((a, b) => (a.date < b.date ? -1 : 1));
  const latest = earlier[earlier.length - 1];
  return latest === undefined ? { status: "none" } : { status: "read", date: latest.date, numbers: latest.numbers, ...(latest.mergedRepositories && { mergedRepositories: latest.mergedRepositories }) };
}
