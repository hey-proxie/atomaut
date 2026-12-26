/**
 * A verdict a reviewer wrote as JSON (HEY-443): read, and turned into the Markdown file every reader of a verdict file expects.
 */
import { closeSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import type { JsonVerdict, MarkdownBeside } from "./verdict-json.types.ts";

/** A larger file is no verdict: a review is a few pages of words. */
const MAX_JSON_BYTES = 1_000_000;

/** A shorter head would match nearly any commit by its prefix. */
const MIN_HEAD_CHARS = 7;

const isJsonVerdict = (read: unknown): read is JsonVerdict => {
  const { head, verdict, body } = (read ?? {}) as Partial<Record<keyof JsonVerdict, unknown>>;
  return typeof head === "string" && head.length >= MIN_HEAD_CHARS && typeof verdict === "string" && typeof body === "string";
};

/**
 * The JSON verdict in the file at `path`, or null when it holds none. Never throws.
 *
 * @param path the file's path
 */
export function jsonVerdictIn(path: string): JsonVerdict | null {
  try {
    return readJsonVerdict(path);
  } catch {
    return null;
  }
}

/** The JSON verdict the file at `path` holds, or null. Throws for a file that cannot be read or parsed. */
function readJsonVerdict(path: string): JsonVerdict | null {
  if (statSync(path).size > MAX_JSON_BYTES || !opensAsObject(path)) return null;
  const read: unknown = JSON.parse(readFileSync(path, "utf8"));
  return isJsonVerdict(read) ? read : null;
}

/** Whether the file at `path` opens as a JSON object does. */
function opensAsObject(path: string): boolean {
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(64);
    return buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, 0)).toString("utf8").trimStart().startsWith("{");
  } finally {
    closeSync(fd);
  }
}

/**
 * The Markdown file of the JSON verdict at `path`: `body` written beside it with the JSON's modified time, so an earlier reviewer's is never taken for a later one's. One already there and at least as new is kept, with what a repost added to it.
 * Null when it cannot be written.
 *
 * @param path the JSON file
 * @param body the verdict's Markdown
 */
export function markdownOfJsonVerdict(path: string, body: string): string | null {
  const target = `${path}.md`;
  try {
    return writtenBeside({ path, target, body });
  } catch {
    rmSync(`${target}.tmp`, { force: true });
    return null;
  }
}

/** Writes `body` to `target` with the modified time of `path`, unless it is already at least as new; answers `target`. It is moved into place only once dated. */
function writtenBeside({ path, target, body }: MarkdownBeside): string {
  const written = statSync(path).mtimeMs;
  if ((statSync(target, { throwIfNoEntry: false })?.mtimeMs ?? -Infinity) >= Math.floor(written)) return target;
  const draft = `${target}.tmp`;
  writeFileSync(draft, body);
  utimesSync(draft, written / 1000, written / 1000);
  renameSync(draft, target);
  return target;
}
