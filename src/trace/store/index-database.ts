/**
 * The SQLite database beside the store (`<store>.index.db`): where each event's line is, and which events still wait for something. It is derived from the store, so it is never migrated: an index of another
 * version is emptied and built again.
 */
import { rmSync } from "node:fs";
import { DatabaseSync, type StatementSync } from "node:sqlite";

import type { IndexDatabase } from "./index.types.ts";
import type { CacheRestore, UserVersionRow, WholeStoreLoad, WriteWork } from "./index-database.types.ts";

/** Raise it when the tables, or what is written in them, change: an index of another version is built again from the store. */
export const INDEX_VERSION = 2;
/** How long a writer waits for another's transaction: longer than the longest one, which builds the index of a large store. */
const BUSY_TIMEOUT_MS = 60_000;
const OPEN_ATTEMPTS = 100;
const OPEN_WAIT_MS = 100;
/** The write-ahead log is cut back to this after a checkpoint, so building the index leaves no log of the index's own size. */
const WAL_LIMIT_BYTES = 67_108_864;

const TABLES = ["meta", "events", "calls_per_hour", "duplicates", "corrections", "asked", "about"];
const SCHEMA = `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value) WITHOUT ROWID;
  CREATE TABLE events (id TEXT NOT NULL UNIQUE, kind TEXT, at INTEGER, owner TEXT, wake TEXT, session TEXT, waiting INTEGER NOT NULL, offset INTEGER NOT NULL, length INTEGER NOT NULL);
  CREATE TABLE calls_per_hour (hour TEXT, account TEXT, calls INTEGER NOT NULL, PRIMARY KEY (hour, account)) WITHOUT ROWID;
  CREATE TABLE duplicates (id TEXT, offset INTEGER, PRIMARY KEY (id, offset)) WITHOUT ROWID;
  CREATE TABLE corrections (id TEXT PRIMARY KEY, offset INTEGER NOT NULL, length INTEGER NOT NULL) WITHOUT ROWID;
  CREATE TABLE asked (id TEXT PRIMARY KEY, evidence TEXT NOT NULL) WITHOUT ROWID;
  CREATE TABLE about (subject TEXT NOT NULL, number INTEGER NOT NULL, event INTEGER NOT NULL, PRIMARY KEY (subject, number, event)) WITHOUT ROWID;
`;
/** The kinds no report reads by kind, and most of the store's lines: left out of `events_kind`. A query must repeat this condition as it is written here, or SQLite does not use the index. */
export const REPORTED_KINDS = "kind NOT IN ('gh_call','api_request')";
/** One index per query that is asked: each adds to what every new event writes. */
export const SECONDARY_INDEXES = `
  CREATE INDEX IF NOT EXISTS events_owner ON events (owner, kind, at) WHERE owner IS NOT NULL;
  CREATE INDEX IF NOT EXISTS events_wake ON events (wake) WHERE wake IS NOT NULL;
  CREATE INDEX IF NOT EXISTS events_waiting ON events (kind) WHERE waiting = 1;
  CREATE INDEX IF NOT EXISTS events_kind ON events (kind, at) WHERE ${REPORTED_KINDS};
  CREATE INDEX IF NOT EXISTS events_session ON events (session, at) WHERE session IS NOT NULL;
`;

/** The page cache of a connection, and of one that is loading a whole store: a load puts ids in random places, and with SQLite's default 2 MB it wrote the same pages to the log thousands of times. */
const CACHE_KB = 16_384;
const LOAD_CACHE_KB = 262_144;

/**
 * Runs `load`, which reads a whole store into the index, with the page cache of a load.
 * @param index the connection
 * @param load what reads the store in
 */
export function loadingWhole(index: IndexDatabase, load: WholeStoreLoad): void {
  const restore = enlargedCache(index.db);
  try {
    load();
  } finally {
    restore();
  }
}

function enlargedCache(database: DatabaseSync): CacheRestore {
  database.exec(`PRAGMA cache_size = -${LOAD_CACHE_KB}`);
  return () => database.exec(`PRAGMA cache_size = -${CACHE_KB}`);
}

/** The database beside the store at `storePath`. */
export const indexPathOf = (storePath: string) => `${storePath}.index.db`;

/**
 * Opens the index of a store. A file that is no database is removed and made again, since everything in it comes from the store.
 * @param storePath the store's path
 * @returns the connection
 */
export function openIndexDatabase(storePath: string): IndexDatabase {
  return opened(indexPathOf(storePath), OPEN_ATTEMPTS);
}

/** Connects to the database at `path`, trying up to `attempts` times. */
function opened(path: string, attempts: number): IndexDatabase {
  try {
    return connect(path);
  } catch (error) {
    return openedAfter(error, path, attempts - 1);
  }
}

/**
 * Tries the database at `path` again, up to `attempts` more times, after `cause`: a file that is no database is removed first, and one that is locked is waited for, because turning on the log of a new database does not wait by itself.
 */
function openedAfter(cause: unknown, path: string, attempts: number): IndexDatabase {
  const message = String((cause as Error).message);
  if (attempts <= 0 || !/not a database|malformed|database is locked/.test(message)) throw cause;
  if (/database is locked/.test(message)) Atomics.wait(new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)), 0, 0, OPEN_WAIT_MS);
  else for (const file of [path, `${path}-wal`, `${path}-shm`]) rmSync(file, { force: true });
  return opened(path, attempts);
}

function connect(path: string): IndexDatabase {
  const database = configured(new DatabaseSync(path));
  const prepared = new Map<string, StatementSync>();
  const statement = (sql: string) => {
    const held = prepared.get(sql) ?? database.prepare(sql);
    prepared.set(sql, held);
    return held;
  };
  return { db: database, statement };
}

/**
 * Sets the connection up, closing it when that fails.
 * @param database the connection to set up
 * @returns the same connection
 */
function configured(database: DatabaseSync): DatabaseSync {
  try {
    database.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA journal_size_limit = ${WAL_LIMIT_BYTES}; PRAGMA cache_size = -${CACHE_KB};`);
    return database;
  } catch (error) {
    return closedFor(database, error);
  }
}

function closedFor(database: DatabaseSync, cause: unknown): never {
  database.close();
  throw cause;
}

/**
 * Runs `work` as the one writer of the index: `BEGIN IMMEDIATE`, so a second writer waits for the commit. A `work` that throws leaves the index as it was.
 * @param database the connection
 * @param work what to do while no other writer can
 * @returns what `work` returned
 */
export function inWriteTransaction<T>(database: DatabaseSync, work: WriteWork<T>): T {
  const transaction = beginWrite(database);
  try {
    return transaction.commit(work());
  } catch (error) {
    return transaction.rollback(error);
  }
}

function beginWrite(database: DatabaseSync) {
  database.exec("BEGIN IMMEDIATE");
  return { commit: <T>(result: T): T => committed(database, result), rollback: (cause: unknown): never => rolledBack(database, cause) };
}

function committed<T>(database: DatabaseSync, result: T): T {
  database.exec("COMMIT");
  return result;
}

function rolledBack(database: DatabaseSync, cause: unknown): never {
  if (database.isTransaction) database.exec("ROLLBACK");
  throw cause;
}

/**
 * The version of the tables, 0 for a database with none.
 * @param index the connection, of which only the database is read
 * @returns the version
 */
export const versionOf = (index: IndexDatabase): number => Number((index.db.prepare("PRAGMA user_version").get() as UserVersionRow).user_version);

/**
 * Empties the database and makes its tables again, inside the caller's transaction. The secondary indexes are the caller's to make, after it has loaded the events.
 * @param index the connection, whose database is emptied
 */
export function resetTables(index: IndexDatabase): void {
  for (const table of TABLES) index.db.exec(`DROP TABLE IF EXISTS ${table}`);
  index.db.exec(SCHEMA);
  index.db.exec(`PRAGMA user_version = ${INDEX_VERSION}`);
}
