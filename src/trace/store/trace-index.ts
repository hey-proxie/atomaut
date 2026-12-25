/**
 * The store through its index: what an ingest asks and writes, reading only the lines it needs. Every write is one `BEGIN IMMEDIATE` transaction that first catches the index up with the file, so two runs never
 * blank or append at the same time; the OTLP receiver appends without it, and the next transaction indexes what it wrote.
 */
import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync } from "node:fs";
import { dirname } from "node:path";
import type { TraceEvent } from "./event-types.ts";
import { catchUp, holdsLineOf, lineAt, type Location, metaOf, setMeta, type StoreFile } from "./index-catch-up.ts";
import { type IndexDb, indexPathOf, INDEX_VERSION, inWriteTransaction, loadingWhole, openIndexDb, resetTables, SECONDARY_INDEXES, versionOf } from "./index-db.ts";
import type { Duplicates } from "./store-reading.ts";

/** What a batch did: the new ids, the stored copies it corrected, and the copies the store already held. */
export type Upserted = { added: number; superseded: number; skipped: number; };

/** The index and the store, inside one write transaction, with the index caught up to the file. */
export type IndexView = IndexDb & {
  /** the event whose line is at `location` */
  read: (location: Location) => TraceEvent;
};

/** A line to append, and, for a correction, the entry it replaces. */
type Change = { line: string; corrects: { id: string; offset: number } | null; };

export type TraceIndex = {
  path: string;
  /** why the index was built again from the store while it has been open, or null */
  rebuilt: () => string | null;
  locked: <T>(work: (view: IndexView) => T) => T;
  has: (id: string) => boolean;
  upsert: (events: TraceEvent[]) => Upserted;
  duplicates: () => Pick<Duplicates, "ids" | "extra">;
  close: () => void;
};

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
    path, locked, rebuilt, ...askedThrough(locked, path),
    close: () => index.db.close(),
  };
}

function indexBeside(path: string): IndexDb {
  mkdirSync(dirname(path), { recursive: true });
  return openIndexDb(path);
}

function askedThrough(locked: TraceIndex["locked"], path: string): Pick<TraceIndex, "has" | "upsert" | "duplicates"> {
  return {
    has: (id) => locked((view) => view.statement("SELECT 1 FROM events WHERE id = ?").get(id) !== undefined),
    upsert: (events) => upsertInto(locked, path, events),
    duplicates: () => locked(duplicatesOf),
  };
}

/** The write transaction of the `index` of the store at `path`, and why it has had to build the index again, if it has. */
function lockedOver(index: IndexDb, path: string): Pick<TraceIndex, "locked" | "rebuilt"> {
  let rebuilt: string | null = null;
  const locked = <T>(work: (view: IndexView) => T): T => inWriteTransaction(index.db, () => withStoreFile(path, (store) => {
    rebuilt = bringUpToDate(index, store) ?? rebuilt;
    return work({ ...index, read: (location) => JSON.parse(lineAt(store, location).toString("utf8")) as TraceEvent });
  }));
  return { locked, rebuilt: () => rebuilt };
}

/**
 * Runs `work` while no ingest can write the store, for the one other writer that rewrites it (`compact-store`). A store with no index has no ingest to wait for.
 * @param path the store's path
 * @param work what rewrites the store
 * @returns what `work` returned
 */
export function withStoreLock<T>(path: string, work: () => T): T {
  return existsSync(indexPathOf(path)) ? lockedByIndex(openIndexDb(path), work) : work();
}

function lockedByIndex<T>(index: IndexDb, work: () => T): T {
  try {
    return inWriteTransaction(index.db, work);
  } finally {
    index.db.close();
  }
}

function withStoreFile<T>(path: string, work: (store: StoreFile) => T): T {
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
function bringUpToDate(index: IndexDb, store: StoreFile): string | null {
  const stale = whyStale(index, store);
  if (stale === null) {
    catchUp(index, store);
    return null;
  }
  rebuild(index, store);
  return fstatSync(store.fd).size > 0 ? stale : null;
}

/** Why the `index` cannot be read against the file of `store`, or null. */
function whyStale(index: IndexDb, store: StoreFile): string | null {
  const version = versionOf(index);
  if (version === 0) return "there was no index";
  if (version !== INDEX_VERSION) return `the index is of version ${version}, not ${INDEX_VERSION}`;
  return whyAnotherFile(index, store);
}

function whyAnotherFile(index: IndexDb, store: StoreFile): string | null {
  const { ino, size } = fstatSync(store.fd);
  if (metaOf(index, "inode") !== String(ino)) return "the store file was replaced";
  if (Number(metaOf(index, "offset") ?? 0) > size) return "the store is shorter than what was indexed";
  return isAnchored(index, store) ? null : "the last indexed line is no longer where it was";
}

function isAnchored(index: IndexDb, store: StoreFile): boolean {
  const anchor = metaOf(index, "anchor");
  if (anchor === undefined) return true;
  const { id, ...location } = JSON.parse(String(anchor)) as Location & { id: string };
  return holdsLineOf(store, id, location);
}

/** Empties the `index` and reads the whole file of `store` into it. The intents of corrections in progress are kept, so a run that died in the middle of one leaves no duplicate. */
function rebuild(index: IndexDb, store: StoreFile): void {
  const intents = versionOf(index) === INDEX_VERSION ? (index.db.prepare("SELECT id, offset FROM corrections").all() as { id: string; offset: number }[]) : [];
  loadingWhole(index, () => {
    resetTables(index);
    for (const intent of intents) recordCorrection(index, intent);
    catchUp(index, store);
    index.db.exec(SECONDARY_INDEXES);
  });
  setMeta(index, "inode", String(fstatSync(store.fd).ino));
}

function recordCorrection(index: IndexDb, { id, offset }: { id: string; offset: number; }): void {
  index.statement("INSERT INTO corrections (id, offset) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET offset = excluded.offset").run(id, offset);
}

/**
 * Appends to the store at `path` what it does not hold of `events`, and corrects what it holds differently. The intent to correct is committed BEFORE the append, so a run killed between the append and the
 * commit is finished by the next catch-up; hence a first `locked` transaction that only records intents, and a second that appends.
 */
function upsertInto(locked: TraceIndex["locked"], path: string, events: TraceEvent[]): Upserted {
  const batch = new Map(events.map((event) => [event.id, event]));
  if (batch.size === 0) return { added: 0, superseded: 0, skipped: events.length };
  for (;;) {
    const done = locked((view) => writeBatch(view, path, batch));
    if (done !== null) return { ...done, skipped: events.length - done.added - done.superseded };
  }
}

/** One transaction of an upsert of `batch` through `view`, into the store at `path`: null when it recorded intents, which must be committed before anything is appended. */
function writeBatch(view: IndexView, path: string, batch: Map<string, TraceEvent>): Omit<Upserted, "skipped"> | null {
  const changes = [...batch.values()].flatMap((event) => changeOf(view, event));
  const corrections = changes.flatMap(({ corrects }) => (corrects ? [corrects] : []));
  if (recordUnrecorded(view, corrections)) return null;
  append(view, path, changes);
  return { added: changes.length - corrections.length, superseded: corrections.length };
}

/** A new id is appended. A held one is compared with its stored line through `view`: `event` equal to it is left alone, different is a correction. */
function changeOf(view: IndexView, event: TraceEvent): Change[] {
  const held = view.statement("SELECT offset, length FROM events WHERE id = ?").get(event.id) as Location | undefined;
  const line = JSON.stringify(event);
  if (held !== undefined && JSON.stringify(view.read(held)) === line) return [];
  return [{ line: `${line}\n`, corrects: held === undefined ? null : { id: event.id, offset: held.offset } }];
}

/** Records, through `view`, each of the `corrections` whose intent the index does not hold, and says whether there was one. */
function recordUnrecorded(view: IndexView, corrections: { id: string; offset: number }[]): boolean {
  const unrecorded = corrections.filter(({ id, offset }) => (view.statement("SELECT offset FROM corrections WHERE id = ?").get(id) as { offset: number } | undefined)?.offset !== offset);
  for (const intent of unrecorded) recordCorrection(view, intent);
  return unrecorded.length > 0;
}

function append(view: IndexView, path: string, changes: Change[]): void {
  if (changes.length === 0) return;
  appendFileSync(path, changes.map(({ line }) => line).join(""));
  withStoreFile(path, (store) => catchUp(view, store));
}

/** What `duplicateIds` says of the file, from what catch-up recorded, read through `view`. */
function duplicatesOf(view: IndexView): Pick<Duplicates, "ids" | "extra"> {
  const found = view.statement("SELECT id, COUNT(*) AS extra FROM duplicates GROUP BY id").all() as { id: string; extra: number }[];
  return { ids: new Map(found.map(({ id, extra }) => [id, extra + 1])), extra: found.reduce((sum, { extra }) => sum + extra, 0) };
}
