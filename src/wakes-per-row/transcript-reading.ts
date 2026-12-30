/**
 * Reads the Claude transcripts of a window: which user records are wakes, and which transcript cannot be read at all, so no count is taken from part of it.
 */
import { readFileSync } from "node:fs";

import { sessionOf as sessionOfOrder } from "../accounts/token-audit/transcript-turns.ts";
import { isMostlyUnreadable, scanRecords } from "../ticket-mode/outcomes/jsonl-records.ts";
import type { ScannedLines } from "../ticket-mode/outcomes/jsonl-records.types.ts";
import type { Transcript } from "./index.types.ts";
import type { FoundTranscriptLines, TranscriptLine, WakeRecord } from "./transcript-reading.types.ts";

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
 * Parse one transcript. A line that is not JSON and could have been a wake (its type is `user`, or cannot be read) makes the whole file unreadable, as a file that is mostly cut does: a wake count read off half a file is a
 * lower bound wearing a count's clothes. A cut line of any other type holds no wake, so it is skipped and counted.
 * @param text the transcript's text
 * @param file the transcript's path
 */
export function parseTranscript(text: string, file: string): Transcript {
  const found: FoundTranscriptLines = { wakes: [], compactionLines: [], failures: [] };
  const scanned = scanRecords(text, ({ record, index }) => addTranscriptRecord(found, record, index));
  const failure = cutLineFailure(scanned) ?? found.failures[0];
  if (failure !== undefined) return { ok: false, file, session: sessionOfOrder(text), reason: failure };
  const session = found.wakes.map((wake) => wake.session).find(Boolean) ?? null;
  const skipped = scanned.skipped.length === 0 ? {} : { skippedLines: scanned.skipped.length };
  return { ok: true, file, session, wakes: found.wakes, compactions: found.compactionLines.length, ...skipped };
}

/** Why the lines of `scanned` that are not JSON make the transcript unreadable, or undefined when they do not. PURE. */
function cutLineFailure(scanned: ScannedLines): string | undefined {
  const couldBeWake = scanned.skipped.find(({ type }) => type === null || type === "user");
  const named = couldBeWake ?? (isMostlyUnreadable(scanned) ? scanned.skipped[0] : undefined);
  return named === undefined ? undefined : `line ${named.line} is not JSON (${named.why})`;
}

/**
 * Adds one record's wake, or its compaction summary, to `found`, and the reason the transcript cannot be read when the record makes it unreadable.
 * @param found the wakes read so far, the index of each compaction summary line, and the reasons against reading it
 * @param record the parsed line
 * @param index the line's index, from 0
 */
function addTranscriptRecord(found: FoundTranscriptLines, record: unknown, index: number): void {
  if (isTranscriptLine(record) && record.isCompactSummary === true) found.compactionLines.push(index);
  if (!isWakeRecord(record)) return;
  const at = Date.parse(String(record.timestamp));
  if (Number.isNaN(at)) found.failures.push(`a wake at line ${index + 1} has no readable timestamp`);
  else found.wakes.push({ at, bytes: Buffer.byteLength(record.message.content), session: sessionOfOrder(record.message.content) });
}

const isTranscriptLine = (record: unknown): record is TranscriptLine => typeof record === "object" && record !== null;

/**
 * @param record one parsed transcript line
 */
export const isWake = (record: unknown): boolean => isWakeRecord(record);

function isWakeRecord(record: unknown): record is WakeRecord {
  if (!isTranscriptLine(record)) return false;
  const content = record.message?.content;
  return record.type === "user" && !record.isCompactSummary && !record.isMeta && typeof content === "string" && WAKE_WRAPPER.test(content);
}
