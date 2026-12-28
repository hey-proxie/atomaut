/**
 * Reads the Claude transcripts of a window: which user records are wakes, and which transcript cannot be read at all, so no count is taken from part of it.
 */
import { readFileSync } from "node:fs";

import { sessionOf as sessionOfOrder } from "../accounts/token-audit.ts";
import type { Transcript } from "./index.types.ts";
import type { FoundTranscriptLines } from "./transcript-reading.types.ts";

/** A wake is a transcript user record whose text starts with this (leading whitespace is part of the real shape). */
const WAKE_WRAPPER = /^\s*<pasted_content/;

/** @param file @returns {Transcript} */
export function readOneTranscript(file: string): Transcript {
  try {
    return parseTranscript(readFileSync(file, "utf8"), file);
  } catch (error) {
    return { ok: false, file, session: null, reason: `could not be read (${(error as Error).message})` };
  }
}

/**
 * Parse one transcript. ANY line that is not JSON makes the whole file unreadable: a wake count read off half a file is a lower bound wearing a count's clothes.
 * @param text the transcript's text
 * @param file the transcript's path
 */
export function parseTranscript(text: string, file: string): Transcript {
  const lines = text.split("\n");
  const found: FoundTranscriptLines = { wakes: [], compactionLines: [] };
  for (const [index, line] of lines.entries()) {
    const failure = addTranscriptLine(found, line, index);
    if (failure !== null) return { ok: false, file, session: sessionOfOrder(text), reason: failure };
  }
  const session = found.wakes.map((wake) => wake.session).find(Boolean) ?? null;
  return { ok: true, file, session, wakes: found.wakes, compactions: found.compactionLines.length };
}

/**
 * Adds one line's wake, or its compaction summary, to `found`, and returns the reason the transcript cannot be read when the line makes it unreadable, else `null`.
 * @param found the wakes read so far, and the index of each compaction summary line
 * @param found.wakes the wakes read so far
 * @param found.compactionLines the index of each compaction summary line read so far
 * @param line the transcript line
 * @param index the line's index, from 0
 */
function addTranscriptLine(found: FoundTranscriptLines, line: string, index: number): string | null {
  if (!line.trim()) return null;
  const parsed = parseLine(line, index);
  if (parsed.failure !== undefined) return parsed.failure;
  if (parsed.record?.isCompactSummary === true) found.compactionLines.push(index);
  if (!isWake(parsed.record)) return null;
  const at = Date.parse(parsed.record.timestamp);
  if (Number.isNaN(at)) return `a wake at line ${index + 1} has no readable timestamp`;
  found.wakes.push({ at, bytes: Buffer.byteLength(parsed.record.message.content), session: sessionOfOrder(parsed.record.message.content) });
  return null;
}

function parseLine(line: string, index: number) {
  try {
    return { record: JSON.parse(line) };
  } catch (error) {
    return { failure: `line ${index + 1} is not JSON (${(error as Error).message})` };
  }
}

/**
 * @param record one parsed transcript line
 */
export function isWake(record: any): boolean {
  const content = record?.message?.content;
  return record?.type === "user" && !record.isCompactSummary && !record.isMeta && typeof content === "string" && WAKE_WRAPPER.test(content);
}
