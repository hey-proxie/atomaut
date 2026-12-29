/**
 * How the lines of the store get into its index: every line past the offset the index holds, whoever appended it (the ingest itself, the OTLP receiver, or a run that died after its append).
 * A second line of an id is a CORRECTION when the index holds the intent to replace the first, and the first is then overwritten with newline bytes, which every reader skips; any other second line is a duplicate.
 */
import { fstatSync, fsyncSync, readSync, statSync, writeSync } from "node:fs";

import { NO_USAGE_RECORD, type TraceEvent } from "./event-types.ts";
import type { IndexDatabase, Location, StoreFile } from "./index.types.ts";
import type { CorrectionIntent, HeldLine, IndexedLocation, IndexedRange, Keys, KeysReader, Line, MetaRow, NamedSubject, Numbered, Target } from "./index-catch-up.types.ts";
import { eachLine, idOfLine, NEWLINE_BYTE } from "./store-reading.ts";
import { eventOfStoredText } from "./stored-form.ts";
import { hourOf, isTold } from "./wake-outcomes.ts";

/**
 * What one kind of event is looked up by, and when it waits. A kind not here is found by its id alone. Of the `api_request` events only those that wrote a summary are given an owner: they are the only ones
 * looked up by session, and a session has one of them per compaction and thousands of others.
 */
const KEYS: Record<string, KeysReader> = {
  turn: (event) => ({ owner: event.transcript ?? null, wake: event.wakeId ?? null, session: event.session ?? null }),
  gh_call: (event) => ({ owner: event.sessionId ?? null, waiting: Number(event.keyedBy === "none" && Boolean(event.sessionId || event.unkeyed !== "script")) }),
  wake: (event) => ({ owner: event.session ?? null, waiting: Number(!isTold(event.outcome)) }),
  compaction: (event) => ({ owner: event.transcript ?? null, waiting: Number(event.unmeasured === NO_USAGE_RECORD) }),
  api_request: (event) => ({ owner: event.querySource === "compact" ? (event.sessionId ?? null) : null }),
};

/**
 * Indexes every complete line past the indexed offset, and moves the offset past them. The last one indexed is kept as the anchor, which says later whether the file is still the one that was read.
 * @param index the connection, inside the caller's write transaction
 * @param store the open store
 */
export function catchUp(index: IndexDatabase, store: StoreFile): void {
  const from = Number(metaOf(index, "offset") ?? 0);
  if (fstatSync(store.fd).size <= from) return;
  syncBeforeBlanking(index, store);
  const { end, last } = indexFrom({ index, store }, from);
  setMeta(index, "offset", end);
  if (last !== null) setMeta(index, "anchor", JSON.stringify(last));
}

/** A correction's new line is made durable before its old one is overwritten, so a power cut cannot leave neither: one sync for all the corrections the `index` has in progress on the `store`. */
function syncBeforeBlanking(index: IndexDatabase, store: StoreFile): void {
  if (index.statement("SELECT 1 FROM corrections LIMIT 1").get() !== undefined) fsyncSync(store.fd);
}

/** Indexes each complete line of the `target` store from the byte `from`; returns the byte after the last of them, and the last event among them. */
function indexFrom(target: Target, from: number): IndexedRange {
  let end = from;
  let last: IndexedLocation | null = null;
  eachLine(target.store.fd, (line, terminated) => {
    if (!terminated) return;
    const location = { offset: end, length: line.length };
    if (line.length > 0) last = { id: indexText(target, line, location), ...location };
    end += line.length + 1;
  }, { from });
  return { end, last };
}

/** Indexes one `line` of the `target` store, at `location`, and returns its id. */
function indexText(target: Target, line: Buffer, location: Location): string {
  const event = eventOfStoredText(line.toString("utf8"));
  if (typeof event.id !== "string") throw new TypeError(`a stored line carries no id: ${line.toString("utf8", 0, 120)}`);
  indexLine(target, { event, ...location });
  return event.id;
}

/** Adds a `line` to the index of `target`, or moves the entry of its id to it. */
function indexLine(target: Target, line: Line): void {
  const { event, offset, length } = line;
  const { kind, at, owner, wake, session, waiting } = keysOf(event);
  const added = target.index.statement("INSERT OR IGNORE INTO events (id, kind, at, owner, wake, session, waiting, offset, length) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(event.id, kind, at, owner, wake, session, waiting, offset, length);
  if (Number(added.changes) !== 1) return replaceEntry(target, line);
  countCall(target.index, event);
  nameSubjects(target.index, { rowid: added.lastInsertRowid, event });
}

/**
 * Keeps in `index` which rows and pull requests the `event` at `rowid` names, whatever the repository: more than a report wants, which its own filter then narrows. An entry a correction made wrong is left, for the same reason.
 */
function nameSubjects(index: IndexDatabase, { rowid, event }: Numbered): void {
  nameSubject(index, { rowid, subject: "row", numbers: [event.row, ...(event.rows ?? []), ...(event.touchedRows ?? [])] });
  nameSubject(index, { rowid, subject: "pr", numbers: [event.pr, ...(event.prs ?? []), ...(event.touchedPrs ?? [])] });
}

function nameSubject(index: IndexDatabase, { rowid, subject, numbers }: NamedSubject): void {
  for (const number of numbers) {
    if (typeof number === "number") index.statement("INSERT OR IGNORE INTO about (subject, number, event) VALUES (?, ?, ?)").run(subject, number, rowid);
  }
}

function keysOf(event: TraceEvent): Keys {
  const kind = event.kind ?? null;
  return { kind, at: event.at ?? null, owner: null, wake: null, session: null, waiting: 0, ...KEYS[kind as string]?.(event) };
}

function countCall(index: IndexDatabase, event: TraceEvent): void {
  if (event.kind !== "gh_call") return;
  index.statement("INSERT INTO calls_per_hour (hour, account, calls) VALUES (?, ?, 1) ON CONFLICT (hour, account) DO UPDATE SET calls = calls + 1").run(hourOf(event.at), String(event.account));
}

/** A second line of a held id: the entry in `index` moves to it (`event` at `offset`, of `length` bytes), and the first line of `store` is blanked (a correction) or recorded (a duplicate). */
function replaceEntry({ index, store }: Target, { event, offset, length }: Line): void {
  const held = index.statement("SELECT rowid, offset, length FROM events WHERE id = ?").get(event.id) as HeldLine;
  const intent = index.statement("SELECT offset FROM corrections WHERE id = ?").get(event.id) as CorrectionIntent | undefined;
  if (intent?.offset === held.offset) blank(store, event.id, held);
  else index.statement("INSERT OR IGNORE INTO duplicates (id, offset) VALUES (?, ?)").run(event.id, held.offset);
  index.statement("DELETE FROM corrections WHERE id = ?").run(event.id);
  const { kind, at, owner, wake, session, waiting } = keysOf(event);
  index.statement("UPDATE events SET kind = ?, at = ?, owner = ?, wake = ?, session = ?, waiting = ?, offset = ?, length = ? WHERE id = ?").run(kind, at, owner, wake, session, waiting, offset, length, event.id);
  nameSubjects(index, { rowid: held.rowid, event });
}

/** Overwrites the superseded line of `id` with newlines, only in the file of `store` that was opened and only where the bytes at `location` are still a line of it, or what a killed run left of blanking one. */
function blank(store: StoreFile, id: string, location: Location): void {
  if (statSync(store.path).ino !== fstatSync(store.fd).ino) return;
  if (holdsLineOf(store, id, location)) writeNewlines(store, location);
  else finishBlanking(store, location);
}

/**
 * Finishes a blanking that a killed run left half done. Such a place starts with a newline AFTER a newline, which a file that was rewritten under the same name and inode never does: it holds no empty line.
 * @param store the open store
 * @param location where the superseded line was
 */
export function finishBlanking(store: StoreFile, location: Location): void {
  const before = Math.max(0, location.offset - 1);
  const start = lineAt(store, { offset: before, length: location.offset - before + 1 });
  if (start.every((byte) => byte === NEWLINE_BYTE)) writeNewlines(store, location);
}

/**
 * Overwrites the bytes at `location` with newlines.
 * @param store the open store
 * @param location where, as its offset and length
 */
export function writeNewlines(store: StoreFile, location: Location): void {
  const { offset, length } = location;
  const newlines = Buffer.alloc(length, NEWLINE_BYTE);
  for (let done = 0; done < length;) done += writeSync(store.fd, newlines, done, length - done, offset + done);
}

/**
 * Whether the bytes at `location` are a line of the event `id`.
 * @param store the open store
 * @param id the event
 * @param location where its line was
 * @returns true when they are
 */
export function holdsLineOf(store: StoreFile, id: string, location: Location): boolean {
  const line = lineAt(store, location);
  return line.length === location.length && line[0] !== NEWLINE_BYTE && idIfAny(line) === id;
}

/**
 * The bytes of one line of the store.
 * @param store the open store
 * @param location where the line is, as its offset and length
 * @returns the bytes, shorter than asked when the file ends first
 */
export function lineAt(store: StoreFile, location: Location): Buffer {
  const bytes = Buffer.alloc(location.length);
  return bytes.subarray(0, readSync(store.fd, bytes, 0, location.length, location.offset));
}

/** The id of `line`, or null for bytes that are no line of an event. */
function idIfAny(line: Buffer): string | null {
  try {
    return idOfLine(line);
  } catch (error) {
    return nothingFor(error);
  }
}

function nothingFor(cause: unknown): null {
  if (cause instanceof SyntaxError) return null;
  throw cause;
}

/**
 * A value the index keeps about itself.
 * @param index the connection
 * @param key its name
 * @returns the value, or undefined
 */
export function metaOf(index: IndexDatabase, key: string): string | number | undefined {
  return (index.statement("SELECT value FROM meta WHERE key = ?").get(key) as MetaRow | undefined)?.value;
}

/**
 * Keeps a `value` about the index.
 * @param index the connection
 * @param key its name
 * @param value what is kept under it
 */
export function setMeta(index: IndexDatabase, key: string, value: string | number): void {
  index.statement("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(key, value);
}
