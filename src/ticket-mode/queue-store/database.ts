/**
 * module: the board's database (HEY-274, ADR 0024) -- the queue in SQLite, a row for each ticket's run, run log and CI record, so a change writes its own rows and no other's
 *
 * THE INSTANCE'S BOARD THREAD IS THE ONE WRITER. Other processes open the file read-only (`read.ts`). It is in WAL mode, so a reader never waits on the writer and sees the state of one commit. A save is one transaction, committed before
 * `write` returns. `synchronous` is NORMAL: a commit survives the end of the process, as the renamed file did, and is not forced to the disk for a loss of power, after which the database is whole but may miss the last commits.
 *
 * WHAT CHANGED IS TOLD BY REFERENCE: the store keeps the reference of every part that says the same (`settle.ts`), so no row is compared by its content, and none that stayed is made into JSON.
 */
import { DatabaseSync } from "node:sqlite";
import { attempt } from "../../lib/attempt.ts";
import type { SavedQueue } from "../queue.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";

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

/** The tables, each of a key and its JSON. `board` holds the queue's other fields by name, and the tickets' order. */
type Table = "live_tickets" | "finished_tickets" | "run_log" | "ci_spend" | "board";

/** The row of `board` that holds the ticket keys in the queue's order. */
const ORDER = "ticketOrder";

/** The fields of the queue that have tables of their own. */
const OWN_TABLES: ReadonlySet<string> = new Set<keyof Queue>(["entries", "runLog", "ciSpend"]);

/** Rows by key, each with the value its JSON is made of. */
type Rows = ReadonlyMap<string, unknown>;

/** An open database of the board's state. */
export class QueueDatabase {
  readonly #db: DatabaseSync;

  private constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /** The database at `path`, made with its tables when there is none. THROWS for one of a later version. */
  static open(path: string): QueueDatabase {
    const db = new DatabaseSync(path, { timeout: BUSY_MS });
    db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
    const database = new QueueDatabase(db);
    if (versionOf(db) === 0) database.#inTransaction(() => db.exec(SCHEMA));
    return database.#ofThisVersion(path);
  }

  /** The database at `path`, to read alone. THROWS when there is none, or it is of another version. */
  static openToRead(path: string): QueueDatabase {
    return new QueueDatabase(new DatabaseSync(path, { readOnly: true, timeout: BUSY_MS })).#ofThisVersion(path);
  }

  /** The queue as the last commit left it. */
  read(): SavedQueue {
    let queue: SavedQueue = {};
    this.#inTransaction(() => { queue = this.#queue(); }, "BEGIN");
    return queue;
  }

  /** Save `after` in one transaction, writing the rows whose value is not the very one `before` holds: `before` is the queue last saved here, or null when none was. THROWS, with nothing saved, when it cannot. */
  write(before: Queue | null, after: Queue): void {
    this.#inTransaction(() => this.#writeChanged(before, after));
  }

  /** Replace what the database holds by `queue`, in one transaction that is kept only when `check` passes on the queue read back. */
  replaceAll(queue: Queue, check: (saved: SavedQueue) => void): void {
    this.#inTransaction(() => {
      this.#writeChanged(null, queue);
      check(this.#queue());
    });
  }

  #ofThisVersion(path: string): this {
    const version = versionOf(this.#db);
    if (version === SCHEMA_VERSION) return this;
    this.close();
    throw new Error(`${path} is a board database of version ${version}, and this release reads version ${SCHEMA_VERSION}`);
  }

  close(): void {
    this.#db.close();
  }

  /** Do `work` between `begin` and a commit. THROWS what failed, with nothing changed: that is said and not a failing rollback, since a full disk can have rolled the transaction back already. */
  #inTransaction(work: () => void, begin: "BEGIN" | "BEGIN IMMEDIATE" = "BEGIN IMMEDIATE"): void {
    const done = attempt(() => {
      this.#db.exec(begin);
      work();
      this.#db.exec("COMMIT");
    });
    if (done.ok) return;
    attempt(() => this.#db.exec("ROLLBACK"));
    throw done.error;
  }

  #queue(): SavedQueue {
    const { [ORDER]: order, ...fields } = this.#rowsOf("board");
    const tickets = { ...this.#rowsOf("finished_tickets"), ...this.#rowsOf("live_tickets") };
    const entries = ((order ?? []) as string[]).map((key) => tickets[key] as Entry);
    return { ...fields, entries, runLog: this.#rowsOf("run_log"), ciSpend: this.#rowsOf("ci_spend") } as SavedQueue;
  }

  /** The rows of `table` by key, in the order they were first written where the table keeps one. */
  #rowsOf(table: Table): Record<string, unknown> {
    const order = table === "run_log" || table === "ci_spend" ? " ORDER BY place" : "";
    const rows = this.#db.prepare(`SELECT key, value FROM ${table}${order}`).all() as { key: string; value: string }[];
    return Object.fromEntries(rows.map(({ key, value }) => [key, JSON.parse(value) as unknown]));
  }

  #writeChanged(before: Queue | null, after: Queue): void {
    this.#writeTickets(before?.entries ?? [], after.entries);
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
    if (new Set(is).size !== is.length) throw new Error("the queue holds a ticket twice, so it cannot be saved by ticket");
    if (JSON.stringify(was) !== JSON.stringify(is)) this.#put("board", ORDER, is);
  }

  #writeRows(table: Table, before: Rows, after: Rows): void {
    for (const [key, value] of after) if (before.get(key) !== value) this.#put(table, key, value);
    for (const key of before.keys()) if (!after.has(key)) this.#db.prepare(`DELETE FROM ${table} WHERE key = ?`).run(key);
  }

  #put(table: Table, key: string, value: unknown): void {
    this.#db.prepare(`INSERT INTO ${table} (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`).run(key, JSON.stringify(value));
  }
}

/** The version of the tables `db` holds, 0 for a database with none yet. */
const versionOf = (db: DatabaseSync): number => (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;

const isFinishedRow = ({ phase }: Entry): boolean => phase === "finished";
const isLiveRow = (entry: Entry): boolean => !isFinishedRow(entry);

/** The `entries` that `belong` in a table, by ticket. PURE. */
const entryRows = (entries: readonly Entry[], belong: (entry: Entry) => boolean): Rows => new Map(entries.filter(belong).map((entry) => [entry.ticket.key, entry]));

const orderOf = (entries: readonly Entry[]): string[] => entries.map(({ ticket }) => ticket.key);

const rowsBy = (records: Readonly<Record<string, unknown>> | undefined): Rows => new Map(Object.entries(records ?? {}));

/** The fields of `queue` that have no table of their own, by name; one that is `undefined` is absent. PURE. */
const fieldRows = (queue: Queue | null): Rows => new Map(Object.entries(queue ?? {}).filter(([name, value]) => !OWN_TABLES.has(name) && value !== undefined));
