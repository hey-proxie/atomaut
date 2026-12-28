/**
 * The file of one check's span record (HEY-48), `<stateDir>/tickets/<file>` beside `wait-days.json`, and the pass's write of it. Every call here is async, so the board's loop makes no new blocking call. A file that cannot be
 * read is never written over: it is moved aside.
 */
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import type { MemberTest, TextReader } from "./file.types.ts";
import type { SpanRecord } from "./record.types.ts";

/** Where the board of `stateDirectory` keeps the record in `file`: beside the queue, in its tickets directory. */
export const spanRecordPath = (stateDirectory: string, file: string): string => join(stateDirectory, "tickets", file);

/** Whether `value` is an object that is no list and not null. PURE. */
const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The record in the file at `path`, read with `readText`, or null when there is no file yet. THROWS when it cannot be read or is no record: read as empty, the spans already kept would be written over. */
export async function loadSpanRecord(path: string, readText: TextReader = (file) => readFile(file, "utf8")): Promise<SpanRecord | null> {
  const read = await attemptAsync(() => readText(path));
  if (!read.ok) {
    if ((read.error as NodeJS.ErrnoException)?.code === "ENOENT") return null;
    throw read.error;
  }
  return parseSpanRecord(read.value, path);
}

/** The record in `text`, read from the file at `path`. THROWS when it is no record. PURE. */
export function parseSpanRecord(text: string, path: string): SpanRecord {
  const parsed: unknown = JSON.parse(text);
  if (!isSpanRecord(parsed)) throw new Error(`${path} is not a span record`);
  return parsed;
}

/** Whether `value` is a list whose every member satisfies `isMember`. PURE. */
const isListOf = (value: unknown, isMember: MemberTest): boolean => Array.isArray(value) && value.every(isMember);

/** Whether every one of `keys` of `value` is a finite number. PURE. */
const hasNumbers = (value: unknown, keys: readonly string[]): boolean => isPlainObject(value) && keys.every((key) => Number.isFinite(value[key]));

/** Whether `value` is a span or an open span: an id, a label, its `since` and the time it ends at, named `end` (`until` or `seen`). PURE. */
const isSpan = (value: unknown, end: string): boolean => hasNumbers(value, ["since", end]) && isPlainObject(value) && typeof value.id === "string" && typeof value.label === "string";

/** Whether `value` is what {@link saveSpanRecord} writes: a part that is missing or malformed is not an empty one. PURE. */
export function isSpanRecord(value: unknown): value is SpanRecord {
  if (!isPlainObject(value) || !Number.isFinite(value.since) || !isPlainObject(value.open)) return false;
  return isListOf(value.covered, (each) => hasNumbers(each, ["from", "to"])) && isListOf(value.spans, (each) => isSpan(each, "until")) && Object.values(value.open).every((each) => isSpan(each, "seen"));
}

/**
 * Replace the file at `path` with `record`, whole: write beside it, then rename over it. Returns false, writing nothing, when the folder is not there: the tickets directory is the board's own, and one that is gone is not
 * made again by a write that ran late.
 */
export async function saveSpanRecord(path: string, record: SpanRecord): Promise<boolean> {
  const next = `${path}.next`;
  const wrote = await attemptAsync(async () => {
    await writeFile(next, `${JSON.stringify(record)}\n`);
    await rename(next, path);
  });
  if (wrote.ok) return true;
  if ((wrote.error as NodeJS.ErrnoException)?.code === "ENOENT") return false;
  throw wrote.error;
}

/** Move the file at `path`, which cannot be read, to `<path>.unreadable-<time>`, the time being `at`, and return where it went. The record that began in it is not written over. */
export async function moveAside(path: string, at: number): Promise<string> {
  const aside = `${path}.unreadable-${new Date(at).toISOString().replaceAll(/[:.]/g, "-")}`;
  await rename(path, aside);
  return aside;
}
