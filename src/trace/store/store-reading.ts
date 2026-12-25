/**
 * Reads the store file: its lines as events (the last copy of each id), with the `gh_call` lines as ids only, or as the ids that appear on more than one line.
 */
import { closeSync, existsSync, openSync, readSync } from "node:fs";
import type { TraceEvent } from "./event-types.ts";

/** Bytes read from the store at a time. The file is never held as ONE string: V8 refuses a string past 2^29-24 characters, and the store crossed that at 537,274,044 bytes. */
export const STORE_READ_CHUNK = 8 * 1024 * 1024;
export const NEWLINE_BYTE = 0x0a;

const GH_CALL_AFTER_ID = Buffer.from(',"kind":"gh_call"');

/**
 * The store for a reader of turns and wakes (`check-time`, A11-514): every event except the `gh_call` lines, which are parsed for their ids only. `gh_call` lines are 88% of the store (3.7 M of 4.2 M
 * lines on 2026-12-05), and such a reader needs none of them: parsing them was most of the run's CPU and nearly all of its garbage. A line is a
 * `gh_call` only when its bytes say so right after the id (`{"id":"…","kind":"gh_call"`, the order `JSON.stringify` writes); any other line is parsed, so a writer with another key order costs
 * time, never an event.
 * @param path the store's file
 * @param chunkBytes how many bytes are read at a time
 */
export function readStoreLight(path: string, chunkBytes: number = STORE_READ_CHUNK): { events: TraceEvent[]; unparsed: Set<string>; } {
  const unparsed = new Set<string>();
  if (!existsSync(path)) return { events: [], unparsed };
  const last = new Map<string, TraceEvent>();
  eachLineOfFile(path, (line, _terminated, at) => keepLightLine(line, at, { last, unparsed }), chunkBytes);
  return { events: [...last.values()], unparsed };
}

function keepLightLine(line: Buffer, at: LineAt, { last, unparsed }: { last: Map<string, TraceEvent>; unparsed: Set<string>; }): void {
  if (line.length === 0) return;
  const ghCallId = ghCallIdOf(line);
  if (ghCallId !== null) {
    unparsed.add(ghCallId);
    return;
  }
  const event = eventOfLine(line, at);
  if (event === null) return;
  last.delete(event.id);
  last.set(event.id, event);
}

function ghCallIdOf(line: Buffer): string | null {
  if (!line.subarray(0, ID_PREFIX.length).equals(ID_PREFIX)) return null;
  const close = line.indexOf(QUOTE_BYTE, ID_PREFIX.length);
  if (close === -1 || line.subarray(ID_PREFIX.length, close).includes(BACKSLASH_BYTE)) return null;
  return line.subarray(close + 1, close + 1 + GH_CALL_AFTER_ID.length).equals(GH_CALL_AFTER_ID) ? line.toString("utf8", ID_PREFIX.length, close) : null;
}

/** Where a line that was read starts, and the descriptor it was read from. */
export type LineAt = { fd: number; offset: number; };

function eachLineOfFile(path: string, take: (line: Buffer, terminated: boolean, at: LineAt) => void, chunkBytes: number): void {
  const fd = openSync(path, "r");
  try {
    eachPlacedLine(fd, take, chunkBytes);
  } finally {
    closeSync(fd);
  }
}

function eachPlacedLine(fd: number, take: (line: Buffer, terminated: boolean, at: LineAt) => void, chunkBytes: number): void {
  let offset = 0;
  eachLine(fd, (line, terminated) => {
    take(line, terminated, { fd, offset });
    offset += line.length + 1;
  }, { chunkBytes });
}

/**
 * The event of one line, or null for a line the ingest blanked while it was being read: the reader then holds the start of the old line and the newlines written over the rest of it, and the corrected
 * copy, appended before the blanking, is further on. A line that does not parse and is still in the file THROWS: a damaged store is reported, never read around.
 * @param line the line as it was read
 * @param at where it starts
 * @param at.fd the descriptor it was read from
 * @param at.offset the byte it starts at
 */
export function eventOfLine(line: Buffer, { fd, offset }: LineAt): TraceEvent | null {
  try {
    return JSON.parse(line.toString("utf8")) as TraceEvent;
  } catch (cause) {
    return blankedSince(fd, offset, cause);
  }
}

function blankedSince(fd: number, offset: number, cause: unknown): null {
  const first = Buffer.alloc(1);
  if (readSync(fd, first, 0, 1, offset) === 1 && first[0] === NEWLINE_BYTE) return null;
  throw cause;
}

/**
 * Every line of the file open at `fd`, in order, with whether a newline ended it (only the last can lack one). READ IN CHUNKS AND SPLIT ON THE NEWLINE BYTE
 * (0x0a never occurs inside a multi-byte UTF-8 sequence), so a line is decoded whole and the file's size is no limit. `line` is a view of the chunk: copy it to keep it.
 * @param fd the file descriptor of the file whose lines to read
 * @param take called for each line, with a view of it and whether a newline ended it
 * @param reading where to start, and how much to read at a time
 * @param reading.chunkBytes a parameter so a test can make a line span chunks
 * @param reading.from the byte to start at, or null to read from where the descriptor stands
 */
export function eachLine(fd: number, take: (line: Buffer, terminated: boolean) => void, { chunkBytes = STORE_READ_CHUNK, from = null }: { chunkBytes?: number; from?: number | null; } = {}): void {
  const chunk = Buffer.allocUnsafe(chunkBytes);
  let carry: Buffer = Buffer.alloc(0);
  let position = from;
  for (let read = readSync(fd, chunk, 0, chunkBytes, position); read > 0; read = readSync(fd, chunk, 0, chunkBytes, position)) {
    carry = takeEndedLines(chunk.subarray(0, read), carry, take);
    if (position !== null) position += read;
  }
  take(carry, false);
}

/** Gives `take` each line of `bytes` that a newline ends, the first with `carried` before it, and returns a copy of what no newline ended yet. */
function takeEndedLines(bytes: Buffer, carried: Buffer, take: (line: Buffer, terminated: boolean) => void): Buffer {
  let start = 0;
  for (let end = bytes.indexOf(NEWLINE_BYTE); end !== -1; end = bytes.indexOf(NEWLINE_BYTE, start)) {
    take(start === 0 && carried.length > 0 ? Buffer.concat([carried, bytes.subarray(0, end)]) : bytes.subarray(start, end), true);
    start = end + 1;
  }
  return Buffer.concat(start === 0 ? [carried, bytes] : [bytes.subarray(start)]);
}

const ID_PREFIX = Buffer.from('{"id":"');
const QUOTE_BYTE = 0x22;
const BACKSLASH_BYTE = 0x5c;

/** `ids` maps each id found on more than one line to the number of lines it is on; `extra` is the lines past the first of each, which is what `compact-store` removes. */
export type Duplicates = { lines: number; distinct: number; extra: number; ids: Map<string, number>; };

/**
 * The ids that appear on more than one line of a store file, and how many extra lines they hold: the count `readStore` hides, because it keeps the last copy of each id. It reads the file
 * in chunks and takes each line's id off its first bytes, never parsing a line into an event (the file is hundreds of megabytes and this runs on a clock). The unterminated end is a line a
 * writer is still writing, and is not counted. A missing file holds none.
 * @param path the store file to scan for ids on more than one line
 * @param chunkBytes a parameter so a test can make a line span chunks
 */
export function duplicateIds(path: string, chunkBytes: number = STORE_READ_CHUNK): Duplicates {
  const copies = new Map<string, number>();
  const lines = existsSync(path) ? countIdLines(path, { copies, chunkBytes }) : 0;
  const ids = new Map([...copies].filter(([, count]) => count > 1));
  return { lines, distinct: copies.size, extra: lines - copies.size, ids };
}

function countIdLines(path: string, { copies, chunkBytes }: { copies: Map<string, number>; chunkBytes: number; }): number {
  let lines = 0;
  eachLineOfFile(path, (line, terminated) => {
    if (!terminated || line.length === 0) return;
    const id = idOfLine(line);
    lines += 1;
    copies.set(id, (copies.get(id) ?? 0) + 1);
  }, chunkBytes);
  return lines;
}

/**
 * The id of one stored line WITHOUT parsing the line into an event: an event is written `{"id":"...",...}`, so the id is the bytes up to the next quote. A line that does not start that
 * way, or whose id holds an escape, is parsed as JSON, so the answer never depends on the key order of the writer that wrote it.
 * @param line one stored line, as bytes
 */
export function idOfLine(line: Buffer): string {
  if (line.subarray(0, ID_PREFIX.length).equals(ID_PREFIX)) {
    const close = line.indexOf(QUOTE_BYTE, ID_PREFIX.length);
    if (close !== -1 && !line.subarray(ID_PREFIX.length, close).includes(BACKSLASH_BYTE)) return line.toString("utf8", ID_PREFIX.length, close);
  }
  const { id } = JSON.parse(line.toString("utf8"));
  if (typeof id !== "string") throw new Error(`a stored line carries no id: ${line.toString("utf8", 0, 120)}`);
  return id;
}

/**
 * The store, read ONCE: its events and where each id sits. A run that appends in several batches (the transcripts, then GitHub) shares one of these, so the
 * file is parsed once per run, not once per transcript (the shipped `appendEvents` re-parsed all of it on every call, about 20 GB of JSON for 1,247 transcripts).
 * @param path the store file to read
 * @param read a parameter so a test can count the reads
 * @returns `at` is each id's index in `events`
 */
export function openStore(path: string, read: (path: string) => TraceEvent[] = readStore): { path: string; events: TraceEvent[]; at: Map<string, number>; } {
  const events = read(path);
  return { path, events, at: new Map(events.map((event, position) => [event.id, position])) };
}

/**
 * The events in a store file: the LAST copy of an id is the event, at the position of its last copy. The file holds one line per id (`appendToStore` replaces a superseded
 * copy), but a file written before that, or by a writer that only appends (`otel-receiver.ts`), can carry an id twice, and this is what reads it right.
 * A line that does not parse THROWS, as it did when the file was one string: a store with a damaged line is reported, never read around.
 * A map keeps the position of its first set, so an id is deleted before it is set again to sit at its last copy.
 * @param path the store file whose events to read
 * @param chunkBytes a parameter so a test can make a line span chunks
 */
export function readStore(path: string, chunkBytes: number = STORE_READ_CHUNK): TraceEvent[] {
  if (!existsSync(path)) return [];
  const last = new Map<string, TraceEvent>();
  eachLineOfFile(path, (line, _terminated, at) => {
    const event = line.length === 0 ? null : eventOfLine(line, at);
    if (event === null) return;
    last.delete(event.id);
    last.set(event.id, event);
  }, chunkBytes);
  return [...last.values()];
}
