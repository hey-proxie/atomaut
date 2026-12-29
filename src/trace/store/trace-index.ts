/**
 * The store through its index: what an ingest asks and writes, reading only the lines it needs. Every write is one `BEGIN IMMEDIATE` transaction that first catches the index up with the file, so two runs never
 * blank or append at the same time; the OTLP receiver appends without it, and the next transaction indexes what it wrote.
 */
import { accessSync, appendFileSync, closeSync, constants, existsSync, fstatSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

import type { TraceEvent } from "./event-types.ts";
import type { IndexDatabase, Location, StoreFile } from "./index.types.ts";
import { catchUp, finishBlanking, holdsLineOf, lineAt, metaOf, setMeta, writeNewlines } from "./index-catch-up.ts";
import { INDEX_VERSION, indexPathOf, inWriteTransaction, loadingWhole, openIndexDatabase, resetTables, SECONDARY_INDEXES, versionOf } from "./index-database.ts";
import { NEWLINE_BYTE } from "./store-reading.ts";
import type { Duplicates } from "./store-reading.types.ts";
import { eventOfStoredText, storedLineOf } from "./stored-form.ts";
import type { Change, DuplicateCount, IndexView, Intent, StoreFileWork, StoreWork, TraceIndex, Upserted, ViewWork, Writer } from "./trace-index.types.ts";

const TAIL_BYTES = 65_536;
const PACKAGE_JSON = new URL("../../../package.json", import.meta.url);
const RELEASE = String(JSON.parse(readFileSync(PACKAGE_JSON, "utf8")).version);

/**
 * Opens the store at `path` through its index, building the index when there is none that matches the file.
 * @param path the store's path
 * @returns the index, to be closed
 */
export function openTraceIndex(path: string): TraceIndex {
  const index = indexBeside(path);
  const { locked, rebuilt } = lockedOver(index, path);
  locked(() => {});
  return {
    path, locked, rebuilt, ...askedThrough({ locked, persist: () => void index.db.exec("PRAGMA wal_checkpoint(PASSIVE)") }, path),
    close: () => index.db.close(),
    [Symbol.dispose]: () => index.db.close(),
  };
}

/**
 * Whether the store at `path` has an index that can be used as it is: one of this version, of this very file, where both can be written. For a command that only reads, which must not build one again.
 * @param path the store's path
 * @returns true when it has
 */
export function hasUsableIndex(path: string): boolean {
  return [dirname(path), path, indexPathOf(path)].every(isWritable) && isIndexOfStore(path);
}

/** Whether the index beside the store at `path` is of this version and of this file. */
function isIndexOfStore(path: string): boolean {
  const index = openIndexDatabase(path);
  try {
    return withStoreFile(path, (store) => whyStale(index, store) === null);
  } finally {
    index.db.close();
  }
}

function isWritable(file: string): boolean {
  try {
    accessSync(file, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function indexBeside(path: string): IndexDatabase {
  mkdirSync(dirname(path), { recursive: true });
  return openIndexDatabase(path);
}

function askedThrough(writer: Writer, path: string): Pick<TraceIndex, "has" | "upsert" | "duplicates"> {
  const { locked } = writer;
  return {
    has: (id) => locked((view) => view.statement("SELECT 1 FROM events WHERE id = ?").get(id) !== undefined),
    upsert: (events) => upsertInto(writer, path, events),
    duplicates: () => locked(duplicatesOf),
  };
}

/** The write transaction of the `index` of the store at `path`, and why it has had to build the index again, if it has. */
function lockedOver(index: IndexDatabase, path: string): Pick<TraceIndex, "locked" | "rebuilt"> {
  let rebuilt: string | null = null;
  const locked = <T>(work: ViewWork<T>): T => inWriteTransaction(index.db, () => withStoreFile(path, (store) => {
    rebuilt = bringUpToDate(index, store) ?? rebuilt;
    return work({ ...index, read: (location) => eventOfStoredText(lineAt(store, location).toString("utf8")) });
  }));
  return { locked, rebuilt: () => rebuilt };
}

/**
 * Runs `work` while no ingest can write the store, for the one other writer that rewrites it (`compact-store`). A store with no index has no ingest to wait for.
 * @param path the store's path
 * @param work what rewrites the store
 * @returns what `work` returned
 */
export function withStoreLock<T>(path: string, work: StoreWork<T>): T {
  return existsSync(indexPathOf(path)) ? lockedByIndex(openIndexDatabase(path), work) : work();
}

function lockedByIndex<T>(index: IndexDatabase, work: StoreWork<T>): T {
  try {
    return inWriteTransaction(index.db, work);
  } finally {
    index.db.close();
  }
}

function withStoreFile<T>(path: string, work: StoreFileWork<T>): T {
  const store = openedStore(path);
  try {
    return work(store);
  } finally {
    closeSync(store.fd);
  }
}

function openedStore(path: string): StoreFile {
  if (!existsSync(path)) closeSync(openSync(path, "a"));
  return { path, fd: openSync(path, "r+") };
}

/** Catches the `index` up with the file of `store`, building it again first when it does not match. Returns why it was built again, when there was something to build. */
function bringUpToDate(index: IndexDatabase, store: StoreFile): string | null {
  const why = caughtUp(index, store);
  forgetOtherReleases(index);
  return why;
}

/** A wake is read again when what it was ruled on changed. The rules are not in that, so a release reads each waiting wake of `index` once. */
function forgetOtherReleases(index: IndexDatabase): void {
  if (metaOf(index, "release") === RELEASE) return;
  index.db.exec("DELETE FROM asked");
  setMeta(index, "release", RELEASE);
}

function caughtUp(index: IndexDatabase, store: StoreFile): string | null {
  const stale = whyStale(index, store);
  if (stale === null) {
    catchUp(index, store);
    return null;
  }
  rebuild(index, store);
  return fstatSync(store.fd).size > 0 ? stale : null;
}

/** Why the `index` cannot be read against the file of `store`, or null. */
function whyStale(index: IndexDatabase, store: StoreFile): string | null {
  const version = versionOf(index);
  if (version === 0) return "there was no index";
  if (version !== INDEX_VERSION) return `the index is of version ${version}, not ${INDEX_VERSION}`;
  return whyAnotherFile(index, store);
}

function whyAnotherFile(index: IndexDatabase, store: StoreFile): string | null {
  const { ino, size } = fstatSync(store.fd);
  if (metaOf(index, "inode") !== String(ino)) return "the store file was replaced";
  if (Number(metaOf(index, "offset") ?? 0) > size) return "the store is shorter than what was indexed";
  return isAnchored(index, store) ? null : "the last indexed line is no longer where it was";
}

function isAnchored(index: IndexDatabase, store: StoreFile): boolean {
  const anchor = metaOf(index, "anchor");
  if (anchor === undefined) return true;
  const { id, ...location } = JSON.parse(String(anchor)) as Intent;
  return holdsLineOf(store, id, location);
}

/** Empties the `index` and reads the whole file of `store` into it. The intents of corrections in progress are kept, so a run that died in the middle of one leaves no duplicate. */
function rebuild(index: IndexDatabase, store: StoreFile): void {
  const intents = keptIntents(index, store);
  loadingWhole(index, () => {
    resetTables(index);
    for (const intent of intents) recordCorrection(index, intent);
    catchUp(index, store);
    index.db.exec(SECONDARY_INDEXES);
  });
  setMeta(index, "inode", String(fstatSync(store.fd).ino));
}

/** The corrections in progress that `index` holds, of whatever version: every one so far has had the table, so a correction a run of the last one died in is finished by the rebuild of this one. In the same file, a line one of them was blanking is finished first, so that the whole of `store` reads. */
function keptIntents(index: IndexDatabase, store: StoreFile): Intent[] {
  if (versionOf(index) === 0) return [];
  const intents = index.db.prepare("SELECT id, offset, length FROM corrections").all() as Intent[];
  if (metaOf(index, "inode") === String(fstatSync(store.fd).ino)) for (const intent of intents) finishBlanking(store, intent);
  return intents;
}

function recordCorrection(index: IndexDatabase, { id, offset, length }: Intent): void {
  index.statement("INSERT INTO corrections (id, offset, length) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET offset = excluded.offset, length = excluded.length").run(id, offset, length);
}

/**
 * Appends to the store at `path` what it does not hold of `events`, and corrects what it holds differently. The intent to correct is committed BEFORE the append, so a run killed between the append and the
 * commit is finished by the next catch-up; hence `writer` first runs a transaction that only records intents, which it makes durable, and then one that appends.
 */
function upsertInto(writer: Writer, path: string, events: TraceEvent[]): Upserted {
  const batch = new Map(events.map((event) => [event.id, event]));
  if (batch.size === 0) return { added: 0, superseded: 0, skipped: events.length };
  const done = writtenInTurns(writer, path, batch);
  return { ...done, skipped: events.length - done.added - done.superseded };
}

/** Transactions of an upsert of `batch` into the store at `path` until one appends: each one before it left intents, which `writer` makes durable. */
function writtenInTurns(writer: Writer, path: string, batch: Map<string, TraceEvent>): Omit<Upserted, "skipped"> {
  let done = writer.locked((view) => writeBatch(view, path, batch));
  while (done === null) {
    writer.persist();
    done = writer.locked((view) => writeBatch(view, path, batch));
  }
  return done;
}

/** One transaction of an upsert of `batch` through `view`, into the store at `path`: null when it recorded intents, which must be committed before anything is appended. */
function writeBatch(view: IndexView, path: string, batch: Map<string, TraceEvent>): Omit<Upserted, "skipped"> | null {
  const changes = batch.values().toArray().flatMap((event) => changeOf(view, event));
  const corrections = changes.flatMap(({ corrects }) => (corrects ? [corrects] : []));
  if (recordUnrecorded(view, corrections)) return null;
  append(view, path, changes);
  return { added: changes.length - corrections.length, superseded: corrections.length };
}

/** A new id is appended. A held one is compared with its stored line through `view`: `event` equal to it is left alone, different is a correction. */
function changeOf(view: IndexView, event: TraceEvent): Change[] {
  const held = view.statement("SELECT offset, length FROM events WHERE id = ?").get(event.id) as Location | undefined;
  const line = storedLineOf(event);
  if (held !== undefined && storedLineOf(view.read(held)) === line) return [];
  return [{ line: `${line}\n`, corrects: held === undefined ? null : { id: event.id, ...held } }];
}

/** Records, through `view`, each of the `corrections` whose intent the index does not hold, and says whether there was one. */
function recordUnrecorded(view: IndexView, corrections: Intent[]): boolean {
  const unrecorded = corrections.filter(({ id, offset }) => (view.statement("SELECT offset FROM corrections WHERE id = ?").get(id) as Pick<Location, "offset"> | undefined)?.offset !== offset);
  for (const intent of unrecorded) recordCorrection(view, intent);
  return unrecorded.length > 0;
}

function append(view: IndexView, path: string, changes: Change[]): void {
  if (changes.length === 0) return;
  withStoreFile(path, endTornLine);
  appendFileSync(path, changes.map(({ line }) => line).join(""));
  withStoreFile(path, (store) => catchUp(view, store));
}

/** Ends the line a killed writer of `store` left without its newline, so the next line is not glued to it. */
function endTornLine(store: StoreFile): void {
  const { size } = fstatSync(store.fd);
  const start = lastLineStart(store, size);
  if (start !== size) endLineAt(store, start);
}

/**
 * Ends the line of `store` that begins at the byte `start`. The newline is APPENDED first, which waits for a write in progress on this file: the receiver appends without the lock, and its line is whole by then. What is still no whole event is what a killed
 * writer left, which no reader could read, and is overwritten with newlines.
 */
function endLineAt(store: StoreFile, start: number): void {
  appendFileSync(store.path, "\n");
  const tail = lineAt(store, { offset: start, length: fstatSync(store.fd).size - start });
  const line = tail.subarray(0, tail.indexOf(NEWLINE_BYTE));
  if (!isWholeJson(line)) writeNewlines(store, { offset: start, length: line.length });
}

/** The byte after the last newline of the `size` bytes of `store`. */
function lastLineStart(store: StoreFile, size: number): number {
  const from = Math.max(0, size - TAIL_BYTES);
  const found = lineAt(store, { offset: from, length: size - from }).lastIndexOf(NEWLINE_BYTE);
  if (found !== -1) return from + found + 1;
  return from === 0 ? 0 : lastLineStart(store, from);
}

function isWholeJson(line: Buffer): boolean {
  try {
    return typeof JSON.parse(line.toString("utf8")) === "object";
  } catch (error) {
    return notJson(error);
  }
}

function notJson(cause: unknown): false {
  if (cause instanceof SyntaxError) return false;
  throw cause;
}

/** What `duplicateIds` says of the file, from what catch-up recorded, read through `view`. */
function duplicatesOf(view: IndexView): Pick<Duplicates, "ids" | "extra"> {
  const found = view.statement("SELECT id, COUNT(*) AS extra FROM duplicates GROUP BY id").all() as DuplicateCount[];
  return { ids: new Map(found.map(({ id, extra }) => [id, extra + 1])), extra: found.reduce((sum, { extra }) => sum + extra, 0) };
}
