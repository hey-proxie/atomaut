/**
 * A transcript's lines, read as records: each line's JSON, where it starts, when it was stamped. A LEAF: it imports only `node:` modules, so the Codex reader of ticket mode (`codex-turns.ts`)
 * reads a session file without the trace store's row-mode imports (ADR 0019 step 3). `src/trace/store.ts` re-exports all three names for its own readers.
 */
import type { ParsedLine, PlacedLine, Rec, RecordsRead, RecordTaker, ScannedLines, SkippedLine, TranscriptRecord } from "./jsonl-records.types.ts";

/** A line's own `type`, read from the start of its cut text: only top-level keys with plain values are passed over, so the `type` of a nested object is never taken for it. */
const OWN_TYPE = /^\s*\{\s*(?:"[^"\\]*(?:\\.[^"\\]*)*"\s*:\s*(?:"[^"\\]*(?:\\.[^"\\]*)*"|-?[\d.eE+-]+|true|false|null)\s*,\s*)*"type"\s*:\s*"([^"\\]*)"/;

/** The start of a Claude or Codex record past the start of a line: the next record was written onto a cut one, so what the line lost is not known. */
const GLUED_RECORD = /.\{"(?:parentUuid|timestamp)":/;

/** The share of a transcript's lines above which the cut ones are a fault of the file, not the odd line the agent program leaves cut (1 in over 700, on 2026-12-28). */
const MOST_CUT_LINES = 0.1;

/**
 * @param text one transcript, or the part of one that starts at a line boundary
 * @returns `start` is a byte offset into `text`; `unreadable` the start of each line that is not JSON;
 *   `tail` where a final line WITHOUT its newline begins when it is not JSON (a half-written line, to be read again), else `null`; `end` where the readable text ends
 */
export function readRecords(text: string): RecordsRead {
  const records: Rec[] = [];
  const { unreadable, end, tail } = scanRecords(text, (record) => { records.push(record); });
  return { records, unreadable, end, tail };
}

/**
 * Hands each line of `text` that is JSON to `onRecord`, in order, and says which were not. It keeps none of the records itself, so a caller that wants part of a long transcript holds only that part.
 * @param text one transcript, or the part of one that starts at a line boundary
 * @param onRecord takes each record
 * @returns `unreadable`, `tail` and `end` as {@link readRecords} gives them; `skipped` each line that is not JSON; `lines` how many lines are not blank
 */
export function scanRecords(text: string, onRecord: RecordTaker): ScannedLines {
  const lines = text.split("\n");
  const written = placedLines(lines).filter(({ line }) => line.trim() !== "");
  const scan = new LineScan(onRecord);
  for (const each of written) scan.take(each);
  const { unreadable, skipped } = scan;
  const tail = unfinishedTail(lines, text, unreadable);
  return { unreadable, end: tail ?? Buffer.byteLength(text), tail, skipped, lines: written.length };
}

function placedLines(lines: readonly string[]): PlacedLine[] {
  let next = 0;
  return lines.map((line, index) => {
    const start = next;
    next += Buffer.byteLength(line) + 1;
    return { line, start, index };
  });
}

/** A scan under way: it hands on each record, and notes each line that is not JSON with the last time a record before it stated. */
class LineScan {
  readonly unreadable: number[] = [];
  readonly skipped: SkippedLine[] = [];
  readonly #onRecord: RecordTaker;
  #lastAt = NaN;

  constructor(onRecord: RecordTaker) {
    this.#onRecord = onRecord;
  }

  /** Reads the line of `placed` as a record, or notes it as unreadable (a live transcript's last line is often half written: counted and reported, never silently dropped). */
  take(placed: PlacedLine): void {
    const parsed = parseLine(placed.line);
    if ("why" in parsed) this.#skip(placed, parsed.why);
    else this.#hand(placed, parsed.record);
  }

  #skip({ line, start, index }: PlacedLine, why: string): void {
    this.unreadable.push(start);
    this.skipped.push({ line: index + 1, at: this.#lastAt, type: ownTypeOf(line), why });
  }

  #hand({ start, index }: PlacedLine, record: TranscriptRecord): void {
    const at = Date.parse(record?.timestamp ?? "");
    if (!Number.isNaN(at)) this.#lastAt = at;
    this.#onRecord({ start, index, at, record });
  }
}

/**
 * Whether too much of a transcript is cut to take anything from it: no line of it can be read, or more than one line is cut and they are over a tenth of its lines. One cut line never refuses a file that has another. PURE.
 * @param scanned what the scan gave
 * @param scanned.lines how many lines are not blank
 * @param scanned.skipped the lines that are not JSON
 */
export function isMostlyUnreadable({ lines, skipped }: Pick<ScannedLines, "lines" | "skipped">): boolean {
  if (skipped.length === 0) return false;
  return skipped.length === lines || (skipped.length > 1 && skipped.length > lines * MOST_CUT_LINES);
}

function unfinishedTail(lines: string[], text: string, unreadable: number[]): number | null {
  const lastLineStart = Buffer.byteLength(text) - Buffer.byteLength(lines.at(-1) ?? "");
  return unreadable.at(-1) === lastLineStart ? lastLineStart : null;
}

/** The `type` of the cut `line`, or null when it cannot be read or another record is glued onto it. */
function ownTypeOf(line: string): string | null {
  return GLUED_RECORD.test(line) ? null : (OWN_TYPE.exec(line)?.[1] ?? null);
}

function parseLine(line: string): ParsedLine {
  try {
    return { record: JSON.parse(line) };
  } catch (error) {
    return { why: (error as Error).message };
  }
}
