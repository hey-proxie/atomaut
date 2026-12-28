/**
 * A verdict a reviewer wrote as JSON (HEY-443): read, and turned into the Markdown file every reader of a verdict file expects.
 */
import { rename, rm, stat, utimes, writeFile } from "node:fs/promises";

import type { JsonVerdict, MarkdownBeside } from "./verdict-json.types.ts";

/** A shorter head would match nearly any commit by its prefix. */
const MIN_HEAD_CHARS = 7;

const isJsonVerdict = (read: unknown): read is JsonVerdict => {
  const { head, verdict, body } = (read ?? {}) as Partial<Record<keyof JsonVerdict, unknown>>;
  return typeof head === "string" && head.length >= MIN_HEAD_CHARS && typeof verdict === "string" && typeof body === "string";
};

/** Whether `start`, the first bytes of a file, opens as a JSON object does. */
export const isOpeningAsObject = (start: string): boolean => start.trimStart().startsWith("{");

/**
 * The JSON verdict `text` holds, or null when it holds none. Never throws.
 *
 * @param text a file's text
 */
export function jsonVerdictOfText(text: string): JsonVerdict | null {
  try {
    const read: unknown = JSON.parse(text);
    return isJsonVerdict(read) ? read : null;
  } catch {
    return null;
  }
}

/**
 * The Markdown file of the JSON verdict at `path`: `body` written beside it with the JSON's modified time, so an earlier reviewer's is never taken for a later one's. One already there and at least as new is kept, with what a repost added to it.
 * Null when it cannot be written.
 *
 * @param path the JSON file
 * @param body the verdict's Markdown
 */
export async function markdownOfJsonVerdict(path: string, body: string): Promise<MarkdownBeside | null> {
  const target = `${path}.md`;
  try {
    return await writtenBeside(path, target, body);
  } catch {
    await rm(`${target}.tmp`, { force: true });
    return null;
  }
}

/** Writes `body` to `target` with the modified time of `path`, unless it is already at least as new. It is moved into place only once dated. */
async function writtenBeside(path: string, target: string, body: string): Promise<MarkdownBeside> {
  const { mtimeMs: written } = await stat(path);
  const there = await stampOf(target);
  if (there !== null && there.mtimeMs >= Math.floor(written)) return { target, written: null };
  const draft = `${target}.tmp`;
  await writeFile(draft, body);
  await utimes(draft, written / 1000, written / 1000);
  await rename(draft, target);
  return { target, written: await stat(target) };
}

async function stampOf(path: string) {
  try {
    return await stat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
