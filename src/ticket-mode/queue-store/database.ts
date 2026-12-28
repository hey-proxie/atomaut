/**
 * module: the board's database (HEY-274, ADR 0024) -- the queue in SQLite, a row for each ticket's run, run log and CI record, so a change writes its own rows and no other's
 *
 * THE INSTANCE'S BOARD THREAD IS THE ONE WRITER OF THE QUEUE. Other processes open the file read-only (`read.ts`), but for the export, which leaves a mark and no state (`exportTo`). It is in WAL mode, so a reader never waits on the writer and sees the state of one commit. A save is one transaction, committed before
 * `write` returns. `synchronous` is NORMAL: a commit survives the end of the process, as the renamed file did, and is not forced to the disk for a loss of power, after which the database is whole but may miss the last commits.
 *
 * WHAT CHANGED IS TOLD BY REFERENCE: the store keeps the reference of every part that says the same (`settle.ts`), so no row is compared by its content, and none that stayed is made into JSON.
 */
import { renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Worker } from "node:worker_threads";
import { attempt } from "../../lib/attempt.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { SavedQueue } from "./queue.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { EntryFilter, KeyValueRow, Rows, SavedQueueCheck, SavedQueueWriter, Table, TransactionWork, VersionRow, Checkpoints, Checkpointing } from "./database.types.ts";
import type { LineSink } from "./store.types.ts";
import { writtenForm } from "./written-form.ts";

/** The version of the tables below, kept in the file: a database of a later one is refused, not misread. */
const SCHEMA_VERSION = 1;

/** How long an open waits on another process's lock before it fails, in ms. */
const BUSY_MS = 5_000;

const SCHEMA = `
  CREATE TABLE live_tickets (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE finished_tickets (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE run_log (place INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, value TEXT NOT NULL);
  CREATE TABLE ci_spend (place INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, value TEXT NOT NULL);
  CREATE TABLE board (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  PRAGMA user_version = ${SCHEMA_VERSION};
`;

/** The row of `board` that holds the ticket keys in the queue's order. */
const ORDER = "ticketOrder";

/** The row of `board` that is there from an export to the next save. */
const EXPORTED = "exported";

/** The fields of the queue that have tables of their own. */
const OWN_TABLES: ReadonlySet<string> = new Set<keyof Queue>(["entries", "runLog", "ciSpend"]);

/** An open database of the board's state. */
export class QueueDatabase {
  readonly #db: DatabaseSync;
  #checkpointer: Worker | null = null;
  /** Resolves on the exit of the thread {@link close} ended. */
  #threadEnd: Promise<number> | undefined;

  private constructor(database: DatabaseSync) {
    this.#db = database;
  }

  /**
   * A new database at `path` that holds `queue`, once `check` has passed on the queue read back. It is made under another name, closed, which forces it to the disk whole, and renamed: a database at `path` is never half made, even after a loss
   * of power. THROWS, with nothing at `path`, when it cannot be made.
   */
  static make(path: string, queue: Queue, check: SavedQueueCheck): QueueDatabase {
    const next = `${path}.next`;
    for (const suffix of ["", "-wal", "-shm"]) rmSync(`${next}${suffix}`, { force: true });
    const database = new DatabaseSync(next);
    const made = attempt(() => new QueueDatabase(database).#fill(queue, check));
    database.close();
    if (!made.ok) throw made.error;
    renameSync(next, path);
    return this.open(path);
  }

  /** The database at `path`, which is there. THROWS for one of another version, an empty one included: what it held is not known to be nothing. */
  static open(path: string): QueueDatabase {
    const { say } = checkpoints;
    const database = new QueueDatabase(openBesideThread(path));
    if (say !== null) database.#checkpointElsewhere(path, say);
    return database;
  }

  /**
   * The database at `path` with SQLite's own checkpoint and no thread, whatever {@link startBackgroundCheckpoints} set: for one that is closed again at once and whose files are then moved, which a thread's connection, closed later, would
   * still write. THROWS as {@link open} does.
   */
  static openAlone(path: string): QueueDatabase {
    return new QueueDatabase(openBoardDatabase(path));
  }

  /** The database at `path`, to read alone. THROWS when there is none, or it is of another version. */
  static openToRead(path: string): QueueDatabase {
    return new QueueDatabase(ofThisVersion(new DatabaseSync(path, { readOnly: true, timeout: BUSY_MS }), path));
  }

  /** The queue as the last commit left it. */
  read(): SavedQueue {
    let queue: SavedQueue = {};
    inTransaction(this.#db, () => { queue = this.#queue(); }, "BEGIN");
    return queue;
  }

  /** Save `after` in one transaction, writing the rows whose value is not the very one `before` holds: `before` is the queue last saved here, or null when none was. THROWS, with nothing saved, when it cannot. */
  write(before: Queue | null, after: Queue): void {
    inTransaction(this.#db, () => this.#writeChanged(before, after));
  }

  /**
   * Hand the queue to `write`, which writes it whole for an older release, and mark this database as {@link wasExported}, with no save between the two: the mark says that what was written is as new as the database. THROWS, unmarked, when
   * `write` does.
   */
  exportTo(write: SavedQueueWriter): void {
    inTransaction(this.#db, () => {
      write(this.#queue());
      this.#put("board", EXPORTED, true);
    });
  }

  /** Whether the queue was exported since the last save here, so that a whole `queue.json` beside it is the newer state. */
  wasExported(): boolean {
    return this.#db.prepare("SELECT 1 FROM board WHERE key = ?").get(EXPORTED) !== undefined;
  }

  #fill(queue: Queue, check: SavedQueueCheck): void {
    this.#db.exec("PRAGMA journal_mode = WAL");
    inTransaction(this.#db, () => {
      this.#db.exec(SCHEMA);
      this.#writeChanged(null, queue);
      check(this.#queue());
    });
  }

  /** SQLite's own checkpoint is off on this database, open at `path`, so a thread that ends is started again while it is open, and `say` told why: the log must not grow without bound. */
  #checkpointElsewhere(path: string, say: LineSink): void {
    const thread = new Worker(join(import.meta.dirname, "checkpoint-thread.ts"), { workerData: { path, limit: checkpoints.limit } });
    thread.unref();
    thread.on("error", (error: Error) => say(`the board database's checkpoint thread failed, and is started again: ${error.message}`));
    thread.once("exit", () => {
      if (this.#checkpointer === thread) setTimeout(() => this.#checkpointer === thread && this.#checkpointElsewhere(path, say), RESTART_MS).unref();
    });
    this.#checkpointer = thread;
  }

  /** Closes the database when a `using` declaration that holds it ends. */
  [Symbol.dispose](): void {
    this.close();
  }

  /** Closes the database. It does not wait for a checkpoint thread, whose connection can still be open on return: {@link closeWithThread} does. */
  close(): void {
    this.#threadEnd = this.#checkpointer?.terminate();
    this.#checkpointer = null;
    this.#db.close();
  }

  /** {@link close}, and resolves once the checkpoint thread has exited, its connection closed, so the files are written no more; at once when there is no thread. */
  async closeWithThread(): Promise<void> {
    this.close();
    await this.#threadEnd;
  }

  #queue(): SavedQueue {
    const board = withoutKeys(this.#rowsOf("board"), EXPORTED);
    const order = board[ORDER];
    const fields = withoutKeys(board, ORDER);
    const tickets = { ...this.#rowsOf("finished_tickets"), ...this.#rowsOf("live_tickets") };
    const entries = ((order ?? []) as string[]).map((key) => tickets[key] as Entry);
    return { ...fields, entries, runLog: this.#rowsOf("run_log"), ciSpend: this.#rowsOf("ci_spend") } as SavedQueue;
  }

  /** The rows of `table` by key, in the order they were first written where the table keeps one. */
  #rowsOf(table: Table): Record<string, unknown> {
    const order = table === "run_log" || table === "ci_spend" ? " ORDER BY place" : "";
    const rows = this.#db.prepare(`SELECT key, value FROM ${table}${order}`).all() as KeyValueRow[];
    return Object.fromEntries(rows.map(({ key, value }) => [key, JSON.parse(value) as unknown]));
  }

  #writeChanged(before: Queue | null, after: Queue): void {
    this.#db.prepare("DELETE FROM board WHERE key = ?").run(EXPORTED);
    this.#writeTickets(newestOfEach(before?.entries ?? []), newestOfEach(after.entries));
    this.#writeRows("run_log", rowsBy(before?.runLog), rowsBy(after.runLog));
    this.#writeRows("ci_spend", rowsBy(before?.ciSpend), rowsBy(after.ciSpend));
    this.#writeRows("board", fieldRows(before), fieldRows(after));
  }

  /** Write the runs of `after` that are not in `before`, each in the table of its phase, and the tickets' order when that did. */
  #writeTickets(before: readonly Entry[], after: readonly Entry[]): void {
    if (before === after) return;
    this.#writeRows("live_tickets", entryRows(before, isLiveRow), entryRows(after, isLiveRow));
    this.#writeRows("finished_tickets", entryRows(before, isFinishedRow), entryRows(after, isFinishedRow));
    const [was, is] = [orderOf(before), orderOf(after)];
    if (JSON.stringify(was) !== JSON.stringify(is)) this.#put("board", ORDER, is);
  }

  #writeRows(table: Table, before: Rows, after: Rows): void {
    for (const [key, value] of after) if (before.get(key) !== value) this.#put(table, key, value);
    for (const key of before.keys()) if (!after.has(key)) this.#db.prepare(`DELETE FROM ${table} WHERE key = ?`).run(key);
  }

  #put(table: Table, key: string, value: unknown): void {
    this.#db.prepare(`INSERT INTO ${table} (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`).run(key, JSON.stringify(value, writtenForm));
  }
}

/**
 * The board's database at `path` as {@link openBoardDatabase} opens it, its own checkpoint off once a thread checkpoints: the log that thread lets grow would else be checkpointed inside a commit on the board's thread (HEY-512).
 * @param path the database's file
 */
export function openBesideThread(path: string): DatabaseSync {
  return openBoardDatabase(path, checkpoints.say === null ? "here" : "elsewhere");
}

/**
 * The board's database at `path`, which is there, open to write with the board's settings. THROWS, with nothing left open, for one of another version.
 * @param path the database's file
 * @param checkpointing who checkpoints it: SQLite itself, or a thread, its own checkpoint off
 */
export function openBoardDatabase(path: string, checkpointing: Checkpointing = "here"): DatabaseSync {
  const database = new DatabaseSync(path, { timeout: BUSY_MS });
  database.exec(checkpointing === "elsewhere" ? "PRAGMA synchronous = NORMAL; PRAGMA wal_autocheckpoint = 0" : "PRAGMA synchronous = NORMAL");
  return ofThisVersion(database, path);
}

/** The pages the log holds before the thread checkpoints it: 64 MB. */
const CHECKPOINT_PAGES = 16_384;

const checkpoints: Checkpoints = { say: null, limit: CHECKPOINT_PAGES };

/**
 * Checkpoint each database a {@link QueueDatabase} opens from now on from a thread of its own (HEY-490): the checkpoint is what forces the drive, and in a commit it held the board's thread. A commit itself does not change.
 * @param say where a thread that failed is said
 * @param limit the pages the log holds before it is checkpointed
 */
export function startBackgroundCheckpoints(say: LineSink, limit: number = CHECKPOINT_PAGES): void {
  checkpoints.say = say;
  checkpoints.limit = limit;
}

const RESTART_MS = 10_000;

/** `database`, opened from `path`, when its tables are of this release's version. THROWS, with `database` closed, when not. */
function ofThisVersion(database: DatabaseSync, path: string): DatabaseSync {
  const version = versionOf(database);
  if (version === SCHEMA_VERSION) return database;
  database.close();
  throw new Error(`${path} is a board database of version ${version}, and this release reads version ${SCHEMA_VERSION}`);
}

/**
 * Do `work` on `database` between `begin` and a commit. THROWS what failed, with nothing changed: that is said and not a failing rollback, since a full disk can have rolled the transaction back already.
 * @param database an open database
 * @param work what to do in the transaction
 * @param begin how it begins: `BEGIN` for one that only reads
 */
export function inTransaction(database: DatabaseSync, work: TransactionWork, begin: "BEGIN" | "BEGIN IMMEDIATE" = "BEGIN IMMEDIATE"): void {
  const done = attempt(() => {
    database.exec(begin);
    work();
    database.exec("COMMIT");
  });
  if (done.ok) return;
  attempt(() => database.exec("ROLLBACK"));
  throw done.error;
}

/** The version of the tables `database` holds, 0 for a database with none yet. */
const versionOf = (database: DatabaseSync): number => (database.prepare("PRAGMA user_version").get() as VersionRow).user_version;

const isFinishedRow = ({ phase }: Entry): boolean => phase === "finished";
const isLiveRow = (entry: Entry): boolean => !isFinishedRow(entry);

/** The `entries` that `isInTable` keeps, by ticket. PURE. */
const entryRows = (entries: readonly Entry[], isInTable: EntryFilter): Rows => new Map(entries.filter(isInTable).map((entry) => [entry.ticket.key, entry]));

/** `entries` with one run for each ticket, the newest, which is the one a card shows: the very list when no ticket is in it twice. No route queues a ticket twice, and one that did must not stop every later save. PURE. */
export function newestOfEach(entries: readonly Entry[]): readonly Entry[] {
  const newest = new Map(entries.map((entry) => [entry.ticket.key, entry]));
  return newest.size === entries.length ? entries : entries.filter((entry) => newest.get(entry.ticket.key) === entry);
}

const orderOf = (entries: readonly Entry[]): string[] => entries.map(({ ticket }) => ticket.key);

const rowsBy = (records: Readonly<Record<string, unknown>> = {}): Rows => new Map(Object.entries(records));

/** The fields of `queue` that have no table of their own, by name; one that is `undefined` is absent. PURE. */
const fieldRows = (queue: Queue | null): Rows => new Map(Object.entries(queue === null ? {} : queue).filter(([name, value]) => !OWN_TABLES.has(name) && value !== undefined));
