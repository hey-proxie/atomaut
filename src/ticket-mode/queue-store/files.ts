/**
 * module: the board's files on disk (HEY-274, ADR 0024) -- the database that holds its state, the small `queue.json` beside it, and the one move from a `queue.json` that held everything
 *
 * `queue.json` SAYS WHICH OF THE TWO HOLDS. It names the database once the state is there, and is written after the database's commit. One that does not name it was written whole by an older release, before the move or after a person went back
 * to that release, so it is moved, and a database from before it is set aside, never deleted. A stop anywhere in the move leaves that `queue.json` as it was, and the next start moves it again.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { attempt } from "../../lib/attempt.ts";
import { emptyQueue, queueAsRead, type SavedQueue } from "../queue.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { QueueDatabase } from "./database.ts";
import { DATABASE_FILE, isCutShort, namesDatabase, outsideText } from "./outside-file.ts";
import { changedFields } from "./settle.ts";

/** How the files are opened: where `queue.json` is, the workers a queue that names none has, and where a move is said. */
export type QueueFilesOptions = Readonly<{ path: string; max: number; log: (line: string) => void }>;

/** The queue as it was loaded, and how the next one is saved: `save` returns once it is committed, and THROWS when it could not be. */
export type QueueFiles = Readonly<{ queue: Queue; save: (queue: Queue) => void }>;

/**
 * Open the board's state for its one writer, moving a `queue.json` that holds it whole into the database first. A board that never ran has neither file, and gets them with its first save. THROWS when the state cannot be read or moved: a board
 * that started without it would take every run for gone.
 *
 * @param options where the files are, and where a move is said
 */
export function openQueueFiles(options: QueueFilesOptions): QueueFiles {
  const files = new Files(options);
  return { queue: files.load(), save: (queue) => files.save(queue) };
}

class Files {
  readonly #path: string;
  readonly #databasePath: string;
  readonly #max: number;
  readonly #log: (line: string) => void;
  #database: QueueDatabase | null = null;
  /** The queue the database holds, or null while it holds none. */
  #saved: Queue | null = null;
  /** What `queue.json` says, or null when that is not known. */
  #outside: string | null = null;

  constructor({ path, max, log }: QueueFilesOptions) {
    this.#path = path;
    this.#databasePath = join(dirname(path), DATABASE_FILE);
    this.#max = max;
    this.#log = log;
  }

  load(): Queue {
    if (!existsSync(this.#path)) return this.#withoutQueueFile();
    const text = readFileSync(this.#path, "utf8");
    const parsed = JSON.parse(text) as SavedQueue;
    if (namesDatabase(parsed)) return this.#fromDatabase(text);
    if (isCutShort(parsed) && existsSync(this.#databasePath)) return this.#afterOlderRelease();
    return this.#moved(this.#eachTicketOnce(queueAsRead(parsed, this.#max)));
  }

  save(queue: Queue): void {
    mkdirSync(dirname(this.#path), { recursive: true });
    this.#database ??= QueueDatabase.open(this.#databasePath);
    this.#database.write(this.#saved, queue);
    this.#saved = queue;
    this.#writeOutside(outsideText(queue));
  }

  /** No `queue.json`: a board that never ran, unless the database is there without it. */
  #withoutQueueFile(): Queue {
    return existsSync(this.#databasePath) ? this.#fromDatabase(null) : emptyQueue(this.#max);
  }

  /** The queue the database holds, with `queue.json`, which says `outside`, brought up to it: a stop between the two writes leaves it behind. */
  #fromDatabase(outside: string | null): Queue {
    if (!existsSync(this.#databasePath)) throw new Error(`${this.#path} says the board's state is in ${this.#databasePath}, which is not there: put that file back before the board starts`);
    this.#database = QueueDatabase.open(this.#databasePath);
    const queue = queueAsRead(this.#database.read(), this.#max);
    this.#saved = queue;
    this.#outside = outside;
    this.#writeOutside(outsideText(queue));
    return queue;
  }

  /** An older release ran on the small `queue.json` without the export that goes before it, so what it saved is not the queue: the database is, and that file is kept beside it. */
  #afterOlderRelease(): Queue {
    const aside = `${this.#path}.older-release-${stamp()}`;
    copyFileSync(this.#path, aside);
    this.#log(`${this.#path} was saved by an older release that had only part of the queue, so the state is read from ${this.#databasePath}; what that release saved is kept in ${aside}`);
    return this.#fromDatabase(null);
  }

  /** `queue` with one run for each ticket, the newest, which is the one a card shows. No transition queues a ticket twice, so a file that holds one twice was changed by something else: it is said, and the kept file has both. */
  #eachTicketOnce(queue: Queue): Queue {
    const newest = new Map(queue.entries.map((entry) => [entry.ticket.key, entry]));
    const entries = queue.entries.filter((entry) => newest.get(entry.ticket.key) === entry);
    if (entries.length === queue.entries.length) return queue;
    this.#log(`${this.#path} holds ${queue.entries.length - entries.length} older runs of tickets it holds twice, which are not moved`);
    return { ...queue, entries };
  }

  /** `queue`, which `queue.json` holds whole, moved into a new database, read back and compared before the commit, with the old file kept. */
  #moved(queue: Queue): Queue {
    const kept = this.#keepOldFile();
    this.#setDatabaseAside();
    this.#database = this.#databaseOf(queue);
    this.#saved = queue;
    this.#writeOutside(outsideText(queue));
    this.#log(`moved the board's state from ${this.#path} into ${this.#databasePath}: ${countsOf(queue)}, read back and equal; the old file is kept as ${kept}`);
    return queue;
  }

  /** A new database that holds `queue`. THROWS, with an empty one left, when what it holds does not read back as `queue`. */
  #databaseOf(queue: Queue): QueueDatabase {
    const database = QueueDatabase.open(this.#databasePath);
    const replaced = attempt(() => database.replaceAll(queue, (saved) => refuseDifference(queue, queueAsRead(saved, this.#max))));
    if (replaced.ok) return database;
    database.close();
    throw replaced.error;
  }

  /** Copy `queue.json` to a name of its own, unless the copy a stopped move made is there. @returns the copy's path */
  #keepOldFile(): string {
    const first = join(dirname(this.#path), "queue.v1.json");
    if (existsSync(first) && readFileSync(first).equals(readFileSync(this.#path))) return first;
    const kept = existsSync(first) ? join(dirname(this.#path), `queue.v1.${stamp()}.json`) : first;
    copyFileSync(this.#path, kept);
    return kept;
  }

  /** Rename a database that is older than `queue.json` out of the way. Closing it folds its log in, and one that cannot be opened is moved as it is, its log first: a new database must never find the log of another. */
  #setDatabaseAside(): void {
    if (!existsSync(this.#databasePath)) return;
    attempt(() => QueueDatabase.open(this.#databasePath).close());
    const aside = join(dirname(this.#path), `board.${stamp()}.db`);
    for (const suffix of ["-wal", "-shm", ""]) if (existsSync(`${this.#databasePath}${suffix}`)) renameSync(`${this.#databasePath}${suffix}`, `${aside}${suffix}`);
    this.#log(`${this.#path} is newer than ${this.#databasePath}, which is kept as ${aside}`);
  }

  /** Replace `queue.json` by `text`, written beside it and renamed over it, unless it says that already. */
  #writeOutside(text: string): void {
    if (text === this.#outside) return;
    const next = `${this.#path}.next`;
    writeFileSync(next, text);
    renameSync(next, this.#path);
    this.#outside = text;
  }
}

/** THROWS when `saved`, read back from the database, does not hold what `queue` does, naming the fields that differ. */
function refuseDifference(queue: Queue, saved: Queue): void {
  const differ = changedFields(queue, saved);
  if (differ.length > 0) throw new Error(`the board's state was not moved into its database, because ${differ.join(", ")} did not read back as written; queue.json is unchanged`);
}

/** What `queue` holds, counted, for the line that says it was moved. PURE. */
const countsOf = (queue: Queue): string => `${queue.entries.length} runs, ${Object.keys(queue.runLog ?? {}).length} run logs and ${Object.keys(queue.ciSpend ?? {}).length} CI records`;

/** The time now as a part of a file's name. */
const stamp = (): string => new Date().toISOString().replaceAll(/[:.]/g, "-");
